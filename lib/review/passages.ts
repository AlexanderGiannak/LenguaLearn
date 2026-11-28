import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { ContentStatus } from "@/lib/content/constants";
import { ImportError, savePassage } from "@/lib/content/import";
import { passageSchema, type PassageInput } from "@/lib/content/import-schema";
import { wordSpans } from "@/lib/content/reading";
import { applyStatusChanges } from "@/lib/content/status-changes";
import type { getDb } from "@/lib/db/client";
import { lemma, passage, passageWord, reviewLog, sense } from "@/lib/db/schema";
import { BadRequest, HttpError } from "@/lib/http/handler";
import type { Reviewer } from "./access";
import type { PassageEdit } from "./schema";

// Reading practice in the review tool (spec: Content pipeline, step 8). A reviewer checks
// that the Spanish is natural and right for the level, that each word is tagged with the
// sense it really uses, and the translation and question. They may fix the translation and
// the question. The Spanish and its tags are not edited here: a passage with a wrong word
// is rejected (retired), and the pipeline writes a new one.

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const WAITING = ["draft", "ai_checked", "approved"] as const satisfies readonly ContentStatus[];

export async function passageQueue(db: Pick<Db, "select">) {
  return db
    .select({
      id: passage.id,
      key: passage.key,
      kind: passage.kind,
      level: passage.level,
      text: passage.text,
      status: passage.status,
      failures: passage.checkNotes,
    })
    .from(passage)
    .where(inArray(passage.status, WAITING))
    .orderBy(asc(passage.level), asc(passage.kind), asc(passage.key))
    .then((rows) =>
      rows.map(({ failures, ...r }) => ({ ...r, failures: failures?.failures.length ?? 0 })),
    );
}

/** One passage with every word's tag, for the reviewer's page. */
export async function passageForReview(db: Pick<Db, "select"> | Tx, id: number) {
  const [p] = await db.select().from(passage).where(eq(passage.id, id));
  if (!p || p.status === "retired") throw new HttpError(404, "not found");
  const tags = await db
    .select({
      position: passageWord.position,
      start: passageWord.startOffset,
      end: passageWord.endOffset,
      untaught: passageWord.untaught,
      senseId: sense.id,
      senseKey: sense.key,
      gloss: sense.gloss,
      level: sense.level,
      senseStatus: sense.status,
      headword: lemma.headword,
    })
    .from(passageWord)
    .leftJoin(sense, eq(sense.id, passageWord.senseId))
    .leftJoin(lemma, eq(lemma.id, sense.lemmaId))
    .where(eq(passageWord.passageId, id))
    .orderBy(asc(passageWord.position));
  const [lastReject] = await db
    .select({ reason: reviewLog.reason, at: reviewLog.at })
    .from(reviewLog)
    .where(and(eq(reviewLog.passageId, id), eq(reviewLog.action, "reject")))
    .orderBy(desc(reviewLog.at))
    .limit(1);
  return {
    ...p,
    words: tags.map((t) => ({ ...t, surface: p.text.slice(t.start, t.end) })),
    lastReject: lastReject ?? null,
  };
}
export type PassageForReview = Awaited<ReturnType<typeof passageForReview>>;

async function lockPassage(tx: Tx, id: number) {
  const [p] = await tx.select().from(passage).where(eq(passage.id, id)).for("update");
  if (!p || p.status === "retired") throw new HttpError(404, "not found");
  return p;
}

/** The stored passage as import input, with the reviewer's changes applied. */
export function editToPassageInput(p: PassageForReview, edit: PassageEdit): PassageInput {
  const parsed = passageSchema.safeParse({
    key: p.key,
    kind: p.kind,
    level: p.level,
    text: p.text,
    translation: edit.translation,
    ...(p.kind === "passage" && edit.question ? { question: edit.question } : {}),
    words: p.words.map((w) =>
      w.senseKey ? { sense: w.senseKey } : { untaught: w.untaught ?? "function" },
    ),
    source: p.source,
    status: "draft",
    ...(p.checkNotes ? { checkNotes: p.checkNotes } : {}),
  });
  if (!parsed.success) {
    throw new BadRequest(
      parsed.error.issues.map((i) => ({ message: `${i.path.join(".")}: ${i.message}` })),
    );
  }
  return parsed.data;
}

/** Saves a fixed translation or question. A changed passage becomes a draft to approve. */
export async function editPassage(db: Db, reviewer: Reviewer, id: number, edit: PassageEdit) {
  return db.transaction(async (tx) => {
    const p = await lockPassage(tx, id);
    if (p.updatedAt.getTime() !== new Date(edit.loadedAt).getTime()) {
      throw new HttpError(409, "someone changed this passage since you opened it; reload it");
    }
    // Checked before saving: the tags must still match the text the reviewer saw.
    const current = await passageForReview(tx, id);
    if (current.words.length !== wordSpans(current.text).length) {
      throw new HttpError(409, "this passage's tags do not match its text; reject it");
    }
    let rows;
    try {
      rows = await savePassage(tx, editToPassageInput(current, edit));
    } catch (e) {
      if (e instanceof ImportError)
        throw new BadRequest(e.problems.map((message) => ({ message })));
      throw e;
    }
    const changed = rows.some((r) => r.action === "updated");
    if (changed) {
      await tx.insert(reviewLog).values({ reviewerId: reviewer.id, passageId: id, action: "edit" });
    }
    return { changed };
  });
}

export async function approvePassage(db: Db, reviewer: Reviewer, id: number) {
  return db.transaction(async (tx) => {
    const p = await lockPassage(tx, id);
    if (p.status !== "draft" && p.status !== "ai_checked") {
      throw new HttpError(409, "nothing here waits for approval");
    }
    await applyStatusChanges(tx, [{ table: "passage", id, to: "approved" }], "human-review");
    await tx
      .insert(reviewLog)
      .values({ reviewerId: reviewer.id, passageId: id, action: "approve" });
    return { status: "approved" as const };
  });
}

/** Retires a passage with the reviewer's reason; the pipeline writes a different one. */
export async function rejectPassage(db: Db, reviewer: Reviewer, id: number, reason: string) {
  return db.transaction(async (tx) => {
    const p = await lockPassage(tx, id);
    if (p.status === "live") {
      throw new HttpError(409, "a live passage is retired by the admin");
    }
    await applyStatusChanges(tx, [{ table: "passage", id, to: "retired" }]);
    await tx
      .insert(reviewLog)
      .values({ reviewerId: reviewer.id, passageId: id, action: "reject", reason });
    return { status: "retired" as const };
  });
}

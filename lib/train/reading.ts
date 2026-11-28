import { and, asc, eq, inArray, notExists, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  card,
  passage,
  passageRead,
  passageWord,
  sense,
  senseProgress,
  studyRequest,
} from "@/lib/db/schema";
import { levelFromAbility } from "@/lib/engine/ability";
import { recall } from "@/lib/engine/cards";
import { ENGINE_CONFIG } from "@/lib/engine/config";
import { knowsSense, offerText, readingUnlocked, textCoverage } from "@/lib/engine/reading";
import { HttpError } from "@/lib/http/handler";
import { servablePassage } from "@/lib/content/passages";
import { getTrainingContent } from "./content";
import { getProfile, toCard } from "./store";

// Reading practice for learners (spec: Content pipeline, step 8). Texts are shared content,
// written and reviewed ahead of time; which ones a learner is offered is worked out here,
// on the server, from their own cards. Their known words never leave the server.

type Db = ReturnType<typeof getDb>;

/** The learner's level, start level, and a "knows this sense" test from their cards. */
async function knowledge(db: Db, userId: string, now: Date) {
  const [profile, cards] = await Promise.all([
    getProfile(db, userId),
    db
      .select()
      .from(card)
      .where(and(eq(card.userId, userId), eq(card.kind, "recognition"))),
  ]);
  const recallOf = new Map(cards.map((c) => [c.senseId, recall(toCard(c), now)]));
  const content = await getTrainingContent();
  const knows = (senseId: number) =>
    knowsSense({
      recall: recallOf.get(senseId) ?? null,
      level: content.byId.get(senseId)?.level ?? Number.MAX_SAFE_INTEGER,
      startLevel: profile.startLevel,
    });
  return { level: levelFromAbility(profile.ability, profile.startLevel), knows, content };
}

async function wordsOf(db: Db, ids: number[]) {
  if (ids.length === 0) return new Map<number, { senseId: number | null; level: number }[]>();
  const rows = await db
    .select({
      passageId: passageWord.passageId,
      senseId: passageWord.senseId,
      level: sense.level,
    })
    .from(passageWord)
    .leftJoin(sense, eq(sense.id, passageWord.senseId))
    .where(inArray(passageWord.passageId, ids))
    .orderBy(asc(passageWord.passageId), asc(passageWord.position));
  const byPassage = new Map<number, { senseId: number | null; level: number }[]>();
  for (const r of rows) {
    const list = byPassage.get(r.passageId) ?? [];
    list.push({ senseId: r.senseId, level: r.level ?? 0 });
    byPassage.set(r.passageId, list);
  }
  return byPassage;
}

type Knowledge = Awaited<ReturnType<typeof knowledge>>;
type Words = { senseId: number | null; level: number }[];

/**
 * Whether the learner may be offered a text with these words: enough of them known, and
 * none paused. A paused sense has open learner reports and is taught to no one new until
 * it is reviewed (lib/review/reports.ts), so a text showing it as a word to study waits too.
 */
function offerable(words: Words, k: Knowledge): boolean {
  if (words.some((w) => w.senseId !== null && k.content.paused.has(w.senseId))) return false;
  return offerText(coverageOf(words, k));
}

function coverageOf(words: Words, k: Knowledge) {
  return textCoverage(
    words.map((w) =>
      w.senseId === null ? { senseId: null } : { senseId: w.senseId, level: w.level },
    ),
    k.knows,
  );
}

/**
 * A text this learner may open: servable, reading unlocked for them, at most one level up,
 * and offerable (enough words known, none paused). The same rule as the list, so a text cannot be reached
 * by its id when the list would not offer it. Not found otherwise, as for a missing text.
 */
async function openable(db: Db, userId: string, passageId: number, now: Date) {
  const [p] = await db
    .select()
    .from(passage)
    .where(and(eq(passage.id, passageId), servablePassage()));
  const k = await knowledge(db, userId, now);
  if (!p || !readingUnlocked(k.level) || p.level > k.level + 1) {
    throw new HttpError(404, "not found");
  }
  const words = (await wordsOf(db, [p.id])).get(p.id) ?? [];
  if (!offerable(words, k)) throw new HttpError(404, "not found");
  return { p, k };
}

const MAX_LISTED = 30;

/** The texts offered to this learner: unread first, then the harder ones. */
export async function readingList(userId: string, now = new Date()) {
  const db = getDb();
  const k = await knowledge(db, userId, now);
  const { level } = k;
  if (!readingUnlocked(level)) {
    return { unlocked: false as const, level, minLevel: ENGINE_CONFIG.reading.minLevel };
  }
  // A text more than one level above the learner cannot reach the coverage bar.
  const texts = await db
    .select({ id: passage.id, kind: passage.kind, level: passage.level, text: passage.text })
    .from(passage)
    .where(and(servablePassage(), sql`${passage.level} <= ${level + 1}`));
  const words = await wordsOf(
    db,
    texts.map((t) => t.id),
  );
  const read = new Set(
    (
      await db
        .select({ passageId: passageRead.passageId })
        .from(passageRead)
        .where(eq(passageRead.userId, userId))
    ).map((r) => r.passageId),
  );
  const offered = texts
    .filter((t) => offerable(words.get(t.id) ?? [], k))
    .map((t) => ({ ...t, coverage: coverageOf(words.get(t.id) ?? [], k), read: read.has(t.id) }))
    .sort((a, b) => Number(a.read) - Number(b.read) || b.level - a.level || a.id - b.id)
    .slice(0, MAX_LISTED);
  return { unlocked: true as const, level, texts: offered };
}

/** One text for the reader, with each word's meaning and whether the learner knows it. */
export async function readingText(userId: string, passageId: number, now = new Date()) {
  const db = getDb();
  const {
    p,
    k: { knows, content },
  } = await openable(db, userId, passageId, now);
  const words = await db
    .select({
      start: passageWord.startOffset,
      end: passageWord.endOffset,
      senseId: passageWord.senseId,
    })
    .from(passageWord)
    .where(eq(passageWord.passageId, passageId))
    .orderBy(asc(passageWord.position));
  const studying = new Set(
    [
      ...(await db
        .select({ senseId: senseProgress.senseId })
        .from(senseProgress)
        .where(eq(senseProgress.userId, userId))),
      ...(await db
        .select({ senseId: studyRequest.senseId })
        .from(studyRequest)
        .where(eq(studyRequest.userId, userId))),
    ].map((r) => r.senseId),
  );
  const [read] = await db
    .select({ at: passageRead.readAt })
    .from(passageRead)
    .where(and(eq(passageRead.userId, userId), eq(passageRead.passageId, passageId)));
  const tagged = words.map((w) => {
    const s = w.senseId !== null ? content.core.get(w.senseId) : undefined;
    return {
      start: w.start,
      end: w.end,
      senseId: w.senseId,
      headword: s?.display ?? null,
      gloss: s?.gloss ?? null,
      known: w.senseId === null || knows(w.senseId),
      studying: w.senseId !== null && studying.has(w.senseId),
    };
  });
  return {
    id: p.id,
    kind: p.kind,
    level: p.level,
    text: p.text,
    translation: p.translation,
    question:
      p.question && p.options && p.answer !== null
        ? { prompt: p.question, options: p.options, answer: p.answer }
        : null,
    words: tagged,
    read: !!read,
  };
}
export type ReadingText = Awaited<ReturnType<typeof readingText>>;

/** Marks a text read. Only that and when: the comprehension answer is not kept. */
export async function markRead(userId: string, passageId: number, now = new Date()) {
  const db = getDb();
  await openable(db, userId, passageId, now);
  await db.insert(passageRead).values({ userId, passageId }).onConflictDoNothing();
  return { read: true };
}

/**
 * Adds a word met while reading to the learner's study list. It must be a live sense in a
 * text they may open, and they may have only so many waiting to be introduced.
 */
export async function addToStudy(
  userId: string,
  passageId: number,
  senseId: number,
  now = new Date(),
) {
  const db = getDb();
  await openable(db, userId, passageId, now);
  return db.transaction(async (tx) => {
    const [inText] = await tx
      .select({ senseId: passageWord.senseId })
      .from(passageWord)
      .innerJoin(passage, eq(passage.id, passageWord.passageId))
      .where(
        and(
          eq(passageWord.passageId, passageId),
          eq(passageWord.senseId, senseId),
          servablePassage(),
        ),
      )
      .limit(1);
    const content = await getTrainingContent();
    if (!inText || !content.byId.has(senseId)) throw new HttpError(404, "not found");
    const [studied] = await tx
      .select({ senseId: senseProgress.senseId })
      .from(senseProgress)
      .where(and(eq(senseProgress.userId, userId), eq(senseProgress.senseId, senseId)));
    if (studied) return { added: false, studying: true };
    // Serializes one learner's requests, so two at once cannot both pass the limit.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`study:${userId}`}))`);
    const [{ waiting }] = (await tx
      .select({ waiting: sql<number>`count(*)::int` })
      .from(studyRequest)
      .where(
        and(
          eq(studyRequest.userId, userId),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(senseProgress)
              .where(
                and(
                  eq(senseProgress.userId, userId),
                  eq(senseProgress.senseId, studyRequest.senseId),
                ),
              ),
          ),
        ),
      )) as [{ waiting: number }];
    if (waiting >= ENGINE_CONFIG.reading.maxStudyRequests) {
      throw new HttpError(
        409,
        `You have ${waiting} words waiting to be taught. Train a little first, then add more.`,
      );
    }
    const inserted = await tx
      .insert(studyRequest)
      .values({ userId, senseId })
      .onConflictDoNothing()
      .returning({ senseId: studyRequest.senseId });
    return { added: inserted.length > 0, studying: true };
  });
}

/** Words the learner asked to study and has not met yet, oldest first. */
export async function requestedWords(db: Pick<Db, "select">, userId: string): Promise<number[]> {
  const rows = await db
    .select({ senseId: studyRequest.senseId })
    .from(studyRequest)
    .where(eq(studyRequest.userId, userId))
    .orderBy(asc(studyRequest.createdAt), asc(studyRequest.senseId));
  return rows.map((r) => r.senseId);
}

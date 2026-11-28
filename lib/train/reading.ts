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
import { getTrainingContent } from "./content";
import { getProfile, toCard } from "./store";

// Reading practice for learners (spec: Content pipeline, step 8). Texts are shared content,
// written and reviewed ahead of time; which ones a learner is offered is worked out here,
// on the server, from their own cards. Their known words never leave the server.

type Db = ReturnType<typeof getDb>;

/**
 * Live texts whose every linked sense is still live: a sense retired after the text was
 * published takes the text out of reading until it is fixed.
 */
function liveTexts() {
  return and(
    eq(passage.status, "live"),
    notExists(
      getDb()
        .select({ one: sql`1` })
        .from(passageWord)
        .innerJoin(sense, eq(sense.id, passageWord.senseId))
        .where(and(eq(passageWord.passageId, passage.id), sql`${sense.status} <> 'live'`)),
    ),
  );
}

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

const MAX_LISTED = 30;

/** The texts offered to this learner: unread first, then the harder ones. */
export async function readingList(userId: string, now = new Date()) {
  const db = getDb();
  const { level, knows } = await knowledge(db, userId, now);
  if (!readingUnlocked(level)) {
    return { unlocked: false as const, level, minLevel: ENGINE_CONFIG.reading.minLevel };
  }
  // A text more than one level above the learner cannot reach the coverage bar.
  const texts = await db
    .select({ id: passage.id, kind: passage.kind, level: passage.level, text: passage.text })
    .from(passage)
    .where(and(liveTexts(), sql`${passage.level} <= ${level + 1}`));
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
    .map((t) => {
      const ws = (words.get(t.id) ?? []).map((w) =>
        w.senseId === null ? { senseId: null } : { senseId: w.senseId, level: w.level },
      );
      return { ...t, coverage: textCoverage(ws, knows), read: read.has(t.id) };
    })
    .filter((t) => offerText(t.coverage))
    .sort((a, b) => Number(a.read) - Number(b.read) || b.level - a.level || a.id - b.id)
    .slice(0, MAX_LISTED);
  return { unlocked: true as const, level, texts: offered };
}

/** One text for the reader, with each word's meaning and whether the learner knows it. */
export async function readingText(userId: string, passageId: number, now = new Date()) {
  const db = getDb();
  const [p] = await db
    .select()
    .from(passage)
    .where(and(eq(passage.id, passageId), liveTexts()));
  if (!p) throw new HttpError(404, "not found");
  const { knows, content } = await knowledge(db, userId, now);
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
export async function markRead(userId: string, passageId: number) {
  const db = getDb();
  const [p] = await db
    .select({ id: passage.id })
    .from(passage)
    .where(and(eq(passage.id, passageId), liveTexts()));
  if (!p) throw new HttpError(404, "not found");
  await db.insert(passageRead).values({ userId, passageId }).onConflictDoNothing();
  return { read: true };
}

/**
 * Adds a word met while reading to the learner's study list. It must be a live sense in the
 * text they are reading, and they may have only so many waiting to be introduced.
 */
export async function addToStudy(userId: string, passageId: number, senseId: number) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [inText] = await tx
      .select({ senseId: passageWord.senseId })
      .from(passageWord)
      .innerJoin(passage, eq(passage.id, passageWord.passageId))
      .where(
        and(
          eq(passageWord.passageId, passageId),
          eq(passageWord.senseId, senseId),
          eq(passage.status, "live"),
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

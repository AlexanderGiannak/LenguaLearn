import { and, asc, eq, lte } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import { lemma, passage, sense } from "@/lib/db/schema";

type Db = ReturnType<typeof getDb>;

/**
 * What the reading script (npm run content:reading) writes a level's texts from: the live
 * senses at or below the level, the next level's live senses (the few "new" words a text
 * may use), and the texts the level already has, so it writes only what is missing and does
 * not repeat them (rejected, retired ones included, so they are not written again).
 * Content only.
 */
export async function readingInputs(db: Pick<Db, "select">, level: number) {
  const senses = await db
    .select({
      key: sense.key,
      headword: lemma.headword,
      partOfSpeech: lemma.partOfSpeech,
      gloss: sense.gloss,
      level: sense.level,
    })
    .from(sense)
    .innerJoin(lemma, eq(lemma.id, sense.lemmaId))
    .where(and(eq(sense.status, "live"), eq(lemma.status, "live"), lte(sense.level, level + 1)))
    .orderBy(asc(sense.frequencyRank), asc(sense.key));
  const passages = await db
    .select({ key: passage.key, kind: passage.kind, text: passage.text, status: passage.status })
    .from(passage)
    .where(eq(passage.level, level))
    .orderBy(asc(passage.key));
  return { senses, passages };
}

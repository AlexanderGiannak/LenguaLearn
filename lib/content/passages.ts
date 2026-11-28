import { and, eq, notExists, sql } from "drizzle-orm";
import { passage, passageWord, sense } from "@/lib/db/schema";
import { getDb } from "@/lib/db/client";

/**
 * The only condition under which a reading text may reach a learner: the passage is live
 * and every sense it links to is live too. A passage is checked when it goes live
 * (status-changes.ts), but a sense can leave live afterwards: an edit sends it back to
 * review, or it is retired. The passage is then held back rather than retired, and comes
 * back by itself once the sense is live again, so a good text is not thrown away over a
 * fixed gloss. Every learner-facing passage query must use this.
 */
export function servablePassage() {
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

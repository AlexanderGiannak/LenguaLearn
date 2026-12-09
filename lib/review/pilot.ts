import { and, eq, or, sql } from "drizzle-orm";
import { applyStatusChanges } from "@/lib/content/status-changes";
import type { getDb } from "@/lib/db/client";
import { contentFlag, contentReport, lemma, passage, reviewLog, sense } from "@/lib/db/schema";
import { clearTrainingContentCache } from "@/lib/train/content-cache";
import { requireAdmin, type Reviewer } from "./access";
import { liveWithWaiting, publishApproved, waitingRows, type WaitingRow } from "./service";

// The pilot rule (owner, 2026-12-08): before and during the pilot, content that passed the
// automatic checks and the independent AI review goes live without a person reviewing each
// sense. The owner spot-checks a sample first; human review comes later, with the pilot
// teacher, through the same review tool. Senses that failed a check (draft) still need a
// person, and so does anything learners reported or the stats job flagged.

type Db = ReturnType<typeof getDb>;

export const SPOT_CHECK_SIZE = 30;

/**
 * A random sample of senses that passed the checks, for the owner to read before using the
 * pilot rule. The order is seeded by the date, so the list stays the same all day while
 * the owner works through it.
 */
export async function spotCheckSample(db: Pick<Db, "select">, size = SPOT_CHECK_SIZE) {
  return db
    .select({
      senseId: sense.id,
      headword: lemma.headword,
      gloss: sense.gloss,
      level: sense.level,
    })
    .from(sense)
    .innerJoin(lemma, eq(lemma.id, sense.lemmaId))
    .where(eq(sense.status, "ai_checked"))
    .orderBy(sql`md5(${sense.id}::text || current_date::text)`)
    .limit(size);
}

/** Senses a person must look at first: open learner reports or open stats flags. */
const needsPerson = sql`(exists (select 1 from ${contentReport} r
    where r.sense_id = ${sense.id} and r.resolved_at is null)
  or exists (select 1 from ${contentFlag} f
    where f.sense_id = ${sense.id} and f.resolved_at is null))`;

/**
 * Which of a sense's waiting rows the pilot rule approves: rows that passed the checks
 * (ai_checked), new recordings and pictures, and, for a sense that itself passed, its draft
 * lemma and word parts (see PILOT_RULE_DRAFT_TABLES). A draft example, hook, relation or
 * misuse (a failed check, or a person's edit) waits for a person.
 */
export function pilotRows(senseStatus: string, rows: WaitingRow[]): WaitingRow[] {
  return rows.filter(
    (r) =>
      r.from === "ai_checked" ||
      r.table === "audio" ||
      r.table === "image" ||
      (senseStatus === "ai_checked" && (r.table === "lemma" || r.table === "word_part")),
  );
}

/**
 * Admin only: approves everything the pilot rule covers, then publishes every approved row
 * (as the Publish button does). Reading passages that passed their AI review are approved
 * too; publishing holds each one back until every word in it is live.
 */
export async function publishPassedChecks(db: Db, reviewer: Reviewer) {
  requireAdmin(reviewer);
  const approved = await db.transaction(async (tx) => {
    const senses = await tx
      .select({ id: sense.id, lemmaId: sense.lemmaId, status: sense.status })
      .from(sense)
      .where(and(or(eq(sense.status, "ai_checked"), liveWithWaiting), sql`not ${needsPerson}`))
      .orderBy(sense.id)
      .for("update");
    const changes: WaitingRow[] = [];
    const seen = new Set<string>();
    const approvedSenses: number[] = [];
    for (const s of senses) {
      const rows = pilotRows(s.status, await waitingRows(tx, s));
      // Two senses of one word share the lemma row; approve it once.
      const fresh = rows.filter((r) => !seen.has(`${r.table}:${r.id}`));
      for (const r of fresh) seen.add(`${r.table}:${r.id}`);
      if (fresh.length === 0) continue;
      changes.push(...fresh);
      approvedSenses.push(s.id);
    }
    const passages = await tx
      .select({ id: passage.id })
      .from(passage)
      .where(eq(passage.status, "ai_checked"));
    const all = [
      ...changes.map(({ table, id, to }) => ({ table, id, to })),
      ...passages.map((p) => ({ table: "passage" as const, id: p.id, to: "approved" as const })),
    ];
    if (all.length) await applyStatusChanges(tx, all, "pilot-rule");
    const reason = "Pilot rule: passed the automatic checks and the AI review";
    const log = [
      ...approvedSenses.map((senseId) => ({ senseId })),
      ...passages.map((p) => ({ passageId: p.id })),
    ].map((t) => ({ ...t, reviewerId: reviewer.id, action: "approve" as const, reason }));
    if (log.length) await tx.insert(reviewLog).values(log);
    return { senses: approvedSenses.length, passages: passages.length };
  });
  const published = await publishApproved(db, reviewer);
  clearTrainingContentCache();
  return { approved, published };
}

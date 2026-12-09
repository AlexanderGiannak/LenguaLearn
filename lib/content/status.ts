import type { ContentStatus } from "./constants";
import type { ContentTableName } from "./import";

// The content status flow (spec: Non-negotiables, Content pipeline):
// draft → ai_checked → approved → live, with rejections back to draft and retirement
// from anywhere. Content reaches live only from approved, and approved only from
// ai_checked. A retired row comes back as a draft and goes through the flow again.
// The admin status endpoint and the Phase 9 review tool both go through this check; only
// the review tool may approve a draft (see canTransition).
const NEXT: Record<ContentStatus, readonly ContentStatus[]> = {
  draft: ["ai_checked", "retired"],
  ai_checked: ["approved", "draft", "retired"],
  approved: ["live", "draft", "retired"],
  live: ["retired"],
  retired: ["draft"],
};

/**
 * Who is moving the row. "human-review" is the review tool, used by a signed-in reviewer or
 * admin: a person who has looked at the sense may approve a draft directly, including one
 * they just fixed (owner, 2026-11-25). The pipeline and the admin API may not.
 * "pilot-rule" is the admin's publish of everything that passed the AI checks (owner,
 * 2026-12-08: no human review before the pilot). It approves ai_checked rows like the
 * pipeline, and may approve a draft only in the tables below.
 */
export type TransitionActor = "pipeline" | "human-review" | "pilot-rule";

/**
 * Drafts the pilot rule may approve along with a sense that passed the checks: recordings
 * and pictures (which the checks never see and always arrive as drafts), and the lemma and
 * its word parts (a draft only because another sense of the word failed; a sense's own
 * failures include its lemma's, so a passing sense means the lemma's fields passed).
 */
export const PILOT_RULE_DRAFT_TABLES: readonly ContentTableName[] = [
  "audio",
  "image",
  "lemma",
  "word_part",
];

export function canTransition(
  from: ContentStatus,
  to: ContentStatus,
  actor: TransitionActor = "pipeline",
  table?: ContentTableName,
): boolean {
  if (actor === "human-review" && from === "draft" && to === "approved") return true;
  if (
    actor === "pilot-rule" &&
    from === "draft" &&
    to === "approved" &&
    table !== undefined &&
    PILOT_RULE_DRAFT_TABLES.includes(table)
  )
    return true;
  return NEXT[from].includes(to);
}

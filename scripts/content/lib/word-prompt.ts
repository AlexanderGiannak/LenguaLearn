import { createHash } from "node:crypto";
import type { CandidateRow } from "./candidates.ts";
import { VOCABULARY_LIMITED_LEVELS, type GeneratedFile } from "./generated.ts";

// The generation prompt, shared by the API script (generate.mts) and the chat packets
// (packets.mts), so a word written either way follows the same rules and carries the same
// prompt version.

/** Which prompt wrote a word, so words written by an older prompt can be found and redone. */
export function promptVersionOf(prompt: string, vocabularyRule: string): string {
  return createHash("sha256")
    .update(prompt + vocabularyRule)
    .digest("hex")
    .slice(0, 12);
}

/** The system prompt for a level: the rules, plus the vocabulary list if limited. */
export function systemFor(
  level: number,
  prompt: string,
  vocabularyRule: string,
  candidates: CandidateRow[],
): string {
  const rule =
    level <= VOCABULARY_LIMITED_LEVELS
      ? vocabularyRule.replace("{{level}}", String(level)).replace(
          "{{vocabulary}}",
          candidates
            .filter((c) => c.level <= level)
            .map((c) => c.lemma)
            .join(", "),
        )
      : `This word is at level ${level}. Use everyday words a learner at this level already knows; avoid rare words.`;
  return prompt.replace("{{vocabulary_rule}}", rule.trim());
}

/** What the model is told about one candidate (the user message). */
export function candidateMessage(c: CandidateRow) {
  return {
    candidate: c.lemma,
    partsOfSpeech: c.pos,
    frequencyRank: c.rank,
    level: c.level,
    themes: c.themes,
    notes: c.notes || null,
  };
}

/**
 * Whether a saved word is up to date: written by the current prompts from the candidate as
 * it now stands in candidates.csv. Anything else is generated again.
 */
export function isCurrent(
  file: GeneratedFile | undefined,
  c: CandidateRow,
  promptVersion: string,
): boolean {
  if (!file || file.promptVersion !== promptVersion) return false;
  const was = file.candidate;
  return (
    was.level === c.level &&
    was.notes === c.notes &&
    was.pos.join("|") === c.pos.join("|") &&
    was.themes.join("|") === c.themes.join("|")
  );
}

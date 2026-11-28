import { ENGINE_CONFIG } from "./config.ts";

// Which reading texts a learner is offered (spec: Content pipeline, step 8): those whose
// words they already know, at least `reading.coverage` of them, from `reading.minLevel` up.
// Worked out on the server from the learner's cards; nothing here leaves the server.

export type TextWord =
  /** A word linked to a sense, with that sense's level. */
  | { senseId: number; level: number }
  /** A function word, name or number: not taught, so counted as known. */
  | { senseId: null };

/**
 * Whether a learner knows a sense. A studied sense is known while its recognition card's
 * predicted recall is high enough. One never studied is known only if it is below the
 * level the learner placed into: placement found they know most of those.
 */
export function knowsSense(args: {
  /** Recognition recall now, or null if the learner has no recognition card for it. */
  recall: number | null;
  level: number;
  startLevel: number;
}): boolean {
  if (args.recall !== null) return args.recall >= ENGINE_CONFIG.reading.knownMinRecall;
  return args.level < args.startLevel;
}

/** The share of a text's words the learner knows, from 0 to 1. Untaught words count. */
export function textCoverage(words: readonly TextWord[], knows: (senseId: number) => boolean) {
  if (words.length === 0) return 0;
  const known = words.filter((w) => w.senseId === null || knows(w.senseId)).length;
  return known / words.length;
}

export function readingUnlocked(currentLevel: number): boolean {
  return currentLevel >= ENGINE_CONFIG.reading.minLevel;
}

export function offerText(coverage: number): boolean {
  return coverage >= ENGINE_CONFIG.reading.coverage;
}

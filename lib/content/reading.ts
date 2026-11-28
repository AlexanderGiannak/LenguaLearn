// Rules for reading texts (spec: Content pipeline, step 8), shared by the import
// validation, the pipeline scripts (plain Node, so relative imports only) and the reader.

/** A sentence is one sentence of at most this many words. */
export const SENTENCE_MAX_WORDS = 20;
/** A passage is 3–5 sentences, short enough to read in a minute or two. */
export const PASSAGE_SENTENCES = { min: 3, max: 5 } as const;
export const PASSAGE_MAX_WORDS = 90;
/** Senses above the text's level that it may use: the "one or two new ones" of the spec. */
export const MAX_NEW_SENSES = 2;
/** A passage's comprehension question has this many options, in English. */
export const QUESTION_OPTIONS = 4;

export type WordSpan = { start: number; end: number; surface: string };

/**
 * The words of a text, in order: each maximal run of letters and digits. Every word gets
 * one tag (a sense, or untaught), so this one definition decides what a "word" is for
 * tagging, for coverage and for the reader.
 */
export function wordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    spans.push({ start: m.index, end: m.index + m[0].length, surface: m[0] });
  }
  return spans;
}

/** Sentences, counted by their end marks (. ! ? …); a last sentence without one counts too. */
export function sentenceCount(text: string): number {
  return text.split(/[.!?…]+/u).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;
}

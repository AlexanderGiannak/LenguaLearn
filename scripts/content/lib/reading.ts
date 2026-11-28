// Reading practice (spec: Content pipeline, step 8): what the reading script asks Claude
// for, the automatic checks on each text, the independent review's format, and the import
// format. Pure functions; reading.mts does the calls and files.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PassageKind, UntaughtKind } from "../../../lib/content/constants.ts";
import { UNTAUGHT_KINDS } from "../../../lib/content/constants.ts";
import { passageSchema, type ImportPayloadInput } from "../../../lib/content/import-schema.ts";
import { MAX_NEW_SENSES, QUESTION_OPTIONS, wordSpans } from "../../../lib/content/reading.ts";
import type { Failure, Lexicon } from "./checks.ts";

/** Texts written per level unless the command says otherwise. */
export const DEFAULT_TARGET = { sentence: 30, passage: 15 } as const;
/** Texts asked for in one request: small enough that one bad answer costs little. */
export const TEXTS_PER_REQUEST = 5;

/** A live sense the texts may use, as the app lists it (GET /api/admin/reading). */
export type VocabularySense = {
  key: string;
  headword: string;
  partOfSpeech: string;
  gloss: string;
  level: number;
};

// --- Generation ----------------------------------------------------------------------------

/** Fields are nullable rather than optional because structured outputs need every field. */
export const generatedReadingSchema = z.object({
  texts: z.array(
    z.object({
      text: z.string(),
      translation: z.string(),
      /** Passages only: one question in English about the text, with four options. */
      question: z
        .object({ prompt: z.string(), options: z.array(z.string()), answer: z.number().int() })
        .nullable(),
      /** Every word of the text, in order, exactly as written. */
      words: z.array(
        z.object({
          word: z.string(),
          /** The key of the sense this word uses, from the vocabulary list. */
          sense: z.string().nullable(),
          /** Instead of a sense: a function word, a name or a number. */
          untaught: z.enum(UNTAUGHT_KINDS).nullable(),
        }),
      ),
    }),
  ),
});
export type GeneratedText = z.infer<typeof generatedReadingSchema>["texts"][number];

/** The vocabulary block of the system prompt: one sense per line. */
export function vocabularyLines(senses: readonly VocabularySense[], level: number): string {
  const line = (s: VocabularySense) => `${s.key} | ${s.headword} | ${s.gloss}`;
  return [
    `Known words (level ${level} and below):`,
    ...senses.filter((s) => s.level <= level).map(line),
    "",
    `New words (level ${level + 1}; at most ${MAX_NEW_SENSES} per text):`,
    ...senses.filter((s) => s.level === level + 1).map(line),
  ].join("\n");
}

/** What one request asks for. Existing texts are listed so new ones differ from them. */
export function requestFor(opts: {
  level: number;
  kind: PassageKind;
  count: number;
  avoid: readonly string[];
}): string {
  return JSON.stringify({
    level: opts.level,
    kind: opts.kind,
    count: opts.count,
    existingTexts: opts.avoid,
  });
}

// --- Checks --------------------------------------------------------------------------------

/** NFC and trimmed throughout, so offsets and word matching see what will be stored. */
export function normalizeText(t: GeneratedText): GeneratedText {
  const n = (s: string) => s.normalize("NFC").trim();
  return {
    text: n(t.text),
    translation: n(t.translation),
    question: t.question
      ? {
          prompt: n(t.question.prompt),
          options: t.question.options.map(n),
          answer: t.question.answer,
        }
      : null,
    words: t.words.map((w) => ({ ...w, word: n(w.word) })),
  };
}

export function passageKey(level: number, kind: PassageKind, text: string): string {
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 10);
  return `${level}-${kind === "sentence" ? "s" : "p"}-${hash}`;
}

type Tag = { sense: string } | { untaught: UntaughtKind };

export type CheckedText = {
  /** Why the text cannot be stored at all; such a text is dropped and written again. */
  problems: string[];
  /** What a reviewer should look at; such a text arrives as a draft. */
  failures: Failure[];
  tags: Tag[];
};

/**
 * The automatic checks (spec: step 8): every word tagged once and in order, every sense
 * live (in the list the app gave), at most two above the level, and the length rules of
 * the import. Expects normalizeText's output. Untaught words are checked against Wiktionary, so a content word cannot be
 * passed off as a function word to raise a text's coverage.
 */
export function checkText(
  t: GeneratedText,
  opts: {
    level: number;
    kind: PassageKind;
    senses: ReadonlyMap<string, VocabularySense>;
    lexicon: Lexicon;
    existing: ReadonlySet<string>;
  },
): CheckedText {
  const problems: string[] = [];
  const failures: Failure[] = [];
  const spans = wordSpans(t.text);
  if (spans.length !== t.words.length || spans.some((s, i) => s.surface !== t.words[i]!.word)) {
    problems.push("the tagged words do not match the text");
  }
  if (opts.existing.has(t.text)) problems.push("the level already has this text");

  const tags: Tag[] = [];
  const above = new Set<string>();
  t.words.forEach((w, i) => {
    const field = `words.${i}`;
    if (w.sense !== null) {
      const s = opts.senses.get(w.sense);
      if (!s) problems.push(`"${w.word}" names a sense that is not live: ${w.sense}`);
      else if (s.level > opts.level) above.add(s.key);
      tags.push({ sense: w.sense });
      return;
    }
    const kind = w.untaught ?? "function";
    if (w.untaught === null) problems.push(`"${w.word}" has no sense and no reason`);
    const lower = w.word.toLocaleLowerCase("es");
    if (kind === "function") {
      const heads = opts.lexicon.formsOf.get(lower) ?? new Set<string>();
      if (![...heads].some((h) => opts.lexicon.isFunctionWord(h))) {
        failures.push({
          field,
          check: "untaught-word",
          message: `"${w.word}" is marked as a function word, which Wiktionary does not list`,
        });
      }
    } else if (kind === "number" && !/^\p{N}+$/u.test(w.word)) {
      failures.push({ field, check: "untaught-word", message: `"${w.word}" is not a number` });
    } else if (kind === "name" && w.word[0] === w.word[0]!.toLocaleLowerCase("es")) {
      failures.push({ field, check: "untaught-word", message: `"${w.word}" is not capitalized` });
    }
    tags.push({ untaught: kind });
  });
  if (above.size > MAX_NEW_SENSES) {
    problems.push(`uses ${above.size} words above level ${opts.level} (at most ${MAX_NEW_SENSES})`);
  }

  const q = t.question;
  const parsed = passageSchema.safeParse({
    key: passageKey(opts.level, opts.kind, t.text),
    kind: opts.kind,
    level: opts.level,
    text: t.text,
    translation: t.translation,
    ...(opts.kind === "passage" && q ? { question: q } : {}),
    words: tags,
    source: "ai",
    status: "draft",
  });
  if (!parsed.success) {
    for (const i of parsed.error.issues) problems.push(`${i.path.join(".")}: ${i.message}`);
  }
  if (opts.kind === "sentence" && q) problems.push("a sentence has no question");
  if (opts.kind === "passage" && q && q.options.length !== QUESTION_OPTIONS) {
    problems.push(`the question needs ${QUESTION_OPTIONS} options`);
  }
  return { problems: [...new Set(problems)], failures, tags };
}

// --- Review --------------------------------------------------------------------------------

const verdict = z.object({ pass: z.boolean(), reason: z.string() });

export const readingReviewSchema = z.object({
  /** Correct, natural Spanish a teacher would accept, suitable for a school. */
  spanish: verdict,
  /** The English says what the Spanish says. */
  translation: verdict,
  /** Passages: one right answer, answerable from the text alone. Sentences: pass. */
  question: verdict,
  /** Words whose linked meaning is not the one used here (by position, from 0). */
  wrongWords: z.array(z.object({ position: z.number().int(), reason: z.string() })),
});
export type ReadingReview = z.infer<typeof readingReviewSchema>;

/** What the reviewer sees: the text and each word's linked meaning, never keys or costs. */
export function readingReviewInput(
  t: GeneratedText,
  kind: PassageKind,
  senses: ReadonlyMap<string, VocabularySense>,
) {
  return {
    kind,
    text: t.text,
    translation: t.translation,
    question: t.question,
    words: t.words.map((w, position) => {
      const s = w.sense ? senses.get(w.sense) : undefined;
      return {
        position,
        word: w.word,
        meaning: s ? `${s.headword} (${s.partOfSpeech}): ${s.gloss}` : `not taught: ${w.untaught}`,
      };
    }),
  };
}

export function readingReviewFailures(t: GeneratedText, r: ReadingReview): Failure[] {
  const failures: Failure[] = [];
  if (!r.spanish.pass)
    failures.push({ field: "text", check: "reviewer", message: r.spanish.reason });
  if (!r.translation.pass)
    failures.push({ field: "translation", check: "reviewer", message: r.translation.reason });
  if (!r.question.pass)
    failures.push({ field: "question", check: "reviewer", message: r.question.reason });
  for (const w of r.wrongWords) {
    const word = t.words[w.position]?.word;
    // A position outside the text is the reviewer's slip; it still needs a person to look.
    failures.push({
      field: `words.${w.position}`,
      check: "wrong-sense",
      message: word ? `"${word}": ${w.reason}` : w.reason,
    });
  }
  return failures;
}

// --- Import ----------------------------------------------------------------------------

export type ReadingFile = {
  key: string;
  level: number;
  kind: PassageKind;
  generatedAt: string;
  text: GeneratedText;
  tags: Tag[];
  /** Automatic checks and the review. Empty means it arrives as ai_checked. */
  failures: Failure[];
  reviewedAt: string | null;
};

/**
 * The texts to upload: only those the site does not have, and whose linked senses are all
 * live there now. An uploaded text belongs to the review tool, where a reviewer may fix its
 * translation or question; uploading the local copy again would overwrite the fix. A text
 * using a sense the site no longer has live would make the whole import file fail, so it
 * waits (it is uploaded once the sense is live again).
 */
export function textsToUpload(
  files: readonly ReadingFile[],
  onSite: ReadonlySet<string>,
  liveSenses: ReadonlySet<string>,
): { upload: ReadingFile[]; waiting: ReadingFile[] } {
  const pending = files
    .filter((f) => !onSite.has(f.key))
    .sort((a, b) => a.key.localeCompare(b.key));
  const ready = (f: ReadingFile) => f.tags.every((t) => !("sense" in t) || liveSenses.has(t.sense));
  return { upload: pending.filter(ready), waiting: pending.filter((f) => !ready(f)) };
}

/** One level's texts as an import file. A text with any failure arrives as a draft. */
export function toReadingImport(files: readonly ReadingFile[]): ImportPayloadInput {
  return {
    lemmas: [],
    passages: files.map((f) => ({
      key: f.key,
      kind: f.kind,
      level: f.level,
      text: f.text.text,
      translation: f.text.translation,
      ...(f.kind === "passage" && f.text.question ? { question: f.text.question } : {}),
      words: f.tags,
      source: "ai" as const,
      status:
        f.failures.length === 0 && f.reviewedAt ? ("ai_checked" as const) : ("draft" as const),
      checkNotes: {
        checkedAt: f.reviewedAt ?? f.generatedAt,
        failures: f.failures.slice(0, 100),
      },
    })),
  };
}

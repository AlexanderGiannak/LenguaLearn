import { describe, expect, it } from "vitest";
import {
  checkText,
  normalizeText,
  passageKey,
  readingReviewFailures,
  textsToUpload,
  toReadingImport,
  vocabularyLines,
  type GeneratedText,
  type VocabularySense,
} from "./reading.ts";
import type { Lexicon } from "./checks.ts";
import { importPayloadSchema } from "../../../lib/content/import-schema.ts";

// Test fixtures: hand-written Spanish, senses and a tiny lexicon, only for these checks.
const senses: VocabularySense[] = [
  { key: "perro#noun#1", headword: "perro", partOfSpeech: "noun", gloss: "dog", level: 1 },
  { key: "gato#noun#1", headword: "gato", partOfSpeech: "noun", gloss: "cat", level: 1 },
  { key: "zorro#noun#1", headword: "zorro", partOfSpeech: "noun", gloss: "fox", level: 2 },
  { key: "lobo#noun#1", headword: "lobo", partOfSpeech: "noun", gloss: "wolf", level: 2 },
  { key: "oso#noun#1", headword: "oso", partOfSpeech: "noun", gloss: "bear", level: 2 },
];
const byKey = new Map(senses.map((s) => [s.key, s]));
const lexicon: Lexicon = {
  formsOf: new Map([
    ["el", new Set(["el"])],
    ["y", new Set(["y"])],
    ["casa", new Set(["casa"])],
  ]),
  isFunctionWord: (h) => h === "el" || h === "y",
};
const opts = {
  level: 1,
  kind: "sentence" as const,
  senses: byKey,
  lexicon,
  existing: new Set<string>(),
};
const fn = (word: string) => ({ word, sense: null, untaught: "function" as const });
const sense = (word: string, key: string) => ({ word, sense: key, untaught: null });

const good: GeneratedText = {
  text: "El perro y el gato.",
  translation: "The dog and the cat.",
  question: null,
  words: [
    fn("El"),
    sense("perro", "perro#noun#1"),
    fn("y"),
    fn("el"),
    sense("gato", "gato#noun#1"),
  ],
};

describe("checkText", () => {
  it("passes a well-tagged sentence", () => {
    const r = checkText(good, opts);
    expect(r.problems).toEqual([]);
    expect(r.failures).toEqual([]);
    expect(r.tags[1]).toEqual({ sense: "perro#noun#1" });
  });

  it("drops a text whose tags do not match its words", () => {
    const r = checkText({ ...good, words: good.words.slice(1) }, opts);
    expect(r.problems).toContain("the tagged words do not match the text");
  });

  it("drops senses that are not live and more than two new words", () => {
    const unknown = checkText(
      { ...good, words: [...good.words.slice(0, 4), sense("gato", "x#noun#1")] },
      opts,
    );
    expect(unknown.problems.join()).toMatch(/not live/);
    const many = checkText(
      {
        text: "El zorro, el lobo y el oso.",
        translation: "The fox, the wolf and the bear.",
        question: null,
        words: [
          fn("El"),
          sense("zorro", "zorro#noun#1"),
          fn("el"),
          sense("lobo", "lobo#noun#1"),
          fn("y"),
          fn("el"),
          sense("oso", "oso#noun#1"),
        ],
      },
      opts,
    );
    expect(many.problems.join()).toMatch(/3 words above level 1/);
  });

  it("notes a content word passed off as a function word", () => {
    const r = checkText(
      {
        text: "El perro y la casa.",
        translation: "The dog and the house.",
        question: null,
        words: [fn("El"), sense("perro", "perro#noun#1"), fn("y"), fn("la"), fn("casa")],
      },
      opts,
    );
    expect(r.problems).toEqual([]);
    expect(r.failures.map((f) => f.field)).toEqual(["words.3", "words.4"]);
  });

  it("drops a repeat and a sentence that is really two", () => {
    expect(checkText(good, { ...opts, existing: new Set([good.text]) }).problems.join()).toMatch(
      /already has/,
    );
    const two = checkText({ ...good, text: "El perro. Y el gato." }, opts);
    expect(two.problems.join()).toMatch(/one sentence/);
  });
});

describe("normalizeText", () => {
  it("composes accents and trims, so offsets match what is stored", () => {
    const t = normalizeText({ ...good, text: " El niño. " });
    expect(t.text).toBe("El niño.");
  });
});

describe("review and import", () => {
  it("turns a review into failures and the import marks the text a draft", () => {
    const failures = readingReviewFailures(good, {
      spanish: { pass: true, reason: "" },
      translation: { pass: false, reason: "says cats" },
      question: { pass: true, reason: "" },
      wrongWords: [{ position: 1, reason: "means fox here" }],
    });
    expect(failures.map((f) => f.check)).toEqual(["reviewer", "wrong-sense"]);
    const key = passageKey(1, "sentence", good.text);
    const payload = toReadingImport([
      {
        key,
        level: 1,
        kind: "sentence",
        generatedAt: new Date().toISOString(),
        text: good,
        tags: checkText(good, opts).tags,
        failures,
        reviewedAt: new Date().toISOString(),
      },
    ]);
    const parsed = importPayloadSchema.parse(payload);
    expect(parsed.passages[0]!.status).toBe("draft");
    expect(parsed.passages[0]!.key).toMatch(/^1-s-[0-9a-f]{10}$/);
  });

  it("uploads only new texts whose senses are all live on the site", () => {
    const file = (key: string, sense = "perro#noun#1") => ({
      key,
      level: 1,
      kind: "sentence" as const,
      generatedAt: new Date().toISOString(),
      text: good,
      tags: [{ untaught: "function" as const }, { sense }],
      failures: [],
      reviewedAt: null,
    });
    const r = textsToUpload(
      [file("1-s-b"), file("1-s-a"), file("1-s-c"), file("1-s-d", "gone#noun#1")],
      new Set(["1-s-b"]),
      new Set(["perro#noun#1"]),
    );
    expect(r.upload.map((f) => f.key)).toEqual(["1-s-a", "1-s-c"]);
    expect(r.waiting.map((f) => f.key)).toEqual(["1-s-d"]);
  });

  it("lists known and new words separately", () => {
    const lines = vocabularyLines(senses, 1).split("\n");
    expect(lines).toContain("perro#noun#1 | perro | dog");
    expect(lines.indexOf("zorro#noun#1 | zorro | fox")).toBeGreaterThan(
      lines.findIndex((l) => l.startsWith("New words")),
    );
  });
});

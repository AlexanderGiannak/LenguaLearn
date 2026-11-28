import { describe, expect, it } from "vitest";
import { sentenceCount, wordSpans } from "./reading";

// Test fixtures: hand-written Spanish-like strings, only for these rules.
describe("wordSpans", () => {
  it("finds words with accents, ñ and digits, skipping punctuation", () => {
    expect(wordSpans("¿Dónde está el niño? Tengo 3.").map((w) => w.surface)).toEqual([
      "Dónde",
      "está",
      "el",
      "niño",
      "Tengo",
      "3",
    ]);
  });

  it("gives offsets into the text", () => {
    const text = "¡Hola, Ana!";
    for (const w of wordSpans(text)) expect(text.slice(w.start, w.end)).toBe(w.surface);
  });
});

describe("sentenceCount", () => {
  it("counts end marks, and a last sentence without one", () => {
    expect(sentenceCount("Uno. ¿Dos? ¡Tres!")).toBe(3);
    expect(sentenceCount("Uno... dos")).toBe(2);
    expect(sentenceCount("Uno.")).toBe(1);
    expect(sentenceCount("")).toBe(0);
  });
});

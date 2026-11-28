import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "./config.ts";
import { knowsSense, offerText, readingUnlocked, textCoverage, type TextWord } from "./reading.ts";

describe("knowsSense", () => {
  it("goes by recall for a studied sense", () => {
    const min = ENGINE_CONFIG.reading.knownMinRecall;
    expect(knowsSense({ recall: min, level: 5, startLevel: 1 })).toBe(true);
    expect(knowsSense({ recall: min - 0.01, level: 1, startLevel: 3 })).toBe(false);
  });

  it("counts an unstudied sense as known only below the starting level", () => {
    expect(knowsSense({ recall: null, level: 1, startLevel: 2 })).toBe(true);
    expect(knowsSense({ recall: null, level: 2, startLevel: 2 })).toBe(false);
  });
});

describe("textCoverage", () => {
  const words: TextWord[] = [
    { senseId: null },
    { senseId: 1, level: 1 },
    { senseId: 2, level: 1 },
    { senseId: 1, level: 1 },
  ];

  it("counts untaught words and every occurrence of a known sense", () => {
    expect(textCoverage(words, (id) => id === 1)).toBe(0.75);
    expect(textCoverage(words, () => true)).toBe(1);
    expect(textCoverage([], () => true)).toBe(0);
  });

  it("offers a text at the coverage bar, and reading from the minimum level", () => {
    expect(offerText(ENGINE_CONFIG.reading.coverage)).toBe(true);
    expect(offerText(ENGINE_CONFIG.reading.coverage - 0.001)).toBe(false);
    expect(readingUnlocked(ENGINE_CONFIG.reading.minLevel)).toBe(true);
    expect(readingUnlocked(ENGINE_CONFIG.reading.minLevel - 1)).toBe(false);
  });
});

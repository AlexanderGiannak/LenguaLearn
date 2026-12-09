import { describe, expect, it } from "vitest";
import type { CandidateRow } from "./candidates.ts";
import type { GeneratedWord } from "./generated.ts";
import {
  chatGeneratedFile,
  groupIntoPackets,
  packetMarkdown,
  parseAnswerText,
  validateAnswer,
} from "./packets.ts";

// TEST FIXTURES: the Spanish words and sentences below are test data, not content.
const example = {
  text: "Mi casa es grande.",
  surfaceForm: "casa",
  translation: "My house is big.",
  distractors: ["mesa", "calle", "nube"],
};

function answer(): GeneratedWord {
  return {
    skipReason: null,
    lemmas: [
      {
        headword: "casa",
        partOfSpeech: "noun",
        gender: "f",
        articleOverride: null,
        plural: null,
        feminine: null,
        formsNote: null,
        wordParts: [],
        laterSenses: [],
        senses: [
          {
            gloss: "house",
            definition: "A building where people live.",
            register: "neutral",
            region: null,
            cognate: "none",
            cognateEnglish: null,
            concreteness: "concrete",
            imageDescription: "A small house with a red roof.",
            themes: ["home"],
            hook: null,
            relations: [],
            examples: [example, example, example, example],
            misuses: [
              { text: "Hoy casa calor.", why: "-" },
              { text: "La casa me duele.", why: "-" },
            ],
          },
        ],
      },
    ],
  };
}

const row = (rank: number, lemma: string, level = 1): CandidateRow => ({
  rank,
  lemma,
  pos: ["noun"],
  level,
  themes: [],
  notes: "",
});

describe("groupIntoPackets", () => {
  it("splits by size in rank order and never mixes levels", () => {
    const words = [row(3, "c"), row(1, "a"), row(2, "b"), row(501, "x", 2), row(4, "d")];
    expect(groupIntoPackets(words, 3).map((p) => p.map((w) => w.lemma))).toEqual([
      ["a", "b", "c"],
      ["d"],
      ["x"],
    ]);
  });
});

describe("packetMarkdown", () => {
  it("holds the rules, the schema, the words and any problems to fix", () => {
    const md = packetMarkdown({
      name: "001",
      words: [row(1, "casa"), row(2, "mesa")],
      system: "RULES GO HERE",
      promptVersion: "abc123",
      problems: new Map([["mesa", ["example 2: distractor «silla» also fits"]]]),
    });
    expect(md).toContain("RULES GO HERE");
    expect(md).toContain('"candidate":"casa"');
    expect(md).toContain("### mesa");
    expect(md).toContain("distractor «silla» also fits");
    expect(md).not.toContain("### casa");
    expect(md).toContain('"skipReason"');
  });

  it("leaves the problems section out when nothing is being redone", () => {
    const md = packetMarkdown({
      name: "002",
      words: [row(1, "casa")],
      system: "R",
      promptVersion: "v",
    });
    expect(md).not.toContain("Problems found");
  });
});

describe("parseAnswerText", () => {
  it("reads a JSON file of several words", () => {
    const { answers, errors } = parseAnswerText(JSON.stringify({ casa: 1, mesa: 2 }));
    expect(errors).toEqual([]);
    expect([...answers.keys()]).toEqual(["casa", "mesa"]);
  });

  it("reads json blocks out of a pasted chat reply", () => {
    const text =
      'Here you go:\n\n```json\n{"casa": {"a": 1}}\n```\n\nand\n\n```json\n{"mesa": {"b": 2}}\n```\n';
    const { answers, errors } = parseAnswerText(text);
    expect(errors).toEqual([]);
    expect(answers.get("mesa")).toEqual({ b: 2 });
  });

  it("reports broken blocks and keeps the good ones", () => {
    const text = '```json\n{"casa": 1}\n```\n```json\n{"mesa": \n```';
    const { answers, errors } = parseAnswerText(text);
    expect([...answers.keys()]).toEqual(["casa"]);
    expect(errors).toHaveLength(1);
    expect(parseAnswerText("no json here").errors).toHaveLength(1);
  });
});

describe("validateAnswer", () => {
  it("accepts a complete answer", () => {
    expect(validateAnswer(answer()).ok).toBe(true);
  });

  it("refuses a missing field, as structured outputs would", () => {
    const a = answer() as { lemmas: { senses: Record<string, unknown>[] }[] };
    delete a.lemmas[0]!.senses[0]!.gloss;
    const r = validateAnswer(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain("lemmas.0.senses.0.gloss");
  });

  it("refuses the wrong number of examples", () => {
    const a = answer();
    a.lemmas[0]!.senses[0]!.examples.pop();
    const r = validateAnswer(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain("3 examples, not 4");
  });
});

describe("chatGeneratedFile", () => {
  it("records the chat source and no API cost", () => {
    const f = chatGeneratedFile({
      candidate: row(1, "casa"),
      word: answer(),
      model: "claude-opus-5-5",
      promptVersion: "v1",
      at: new Date("2026-12-08T00:00:00Z"),
    });
    expect(f).toMatchObject({
      source: "chat",
      costUsd: 0,
      promptVersion: "v1",
      generatedAt: "2026-12-08T00:00:00.000Z",
    });
  });
});

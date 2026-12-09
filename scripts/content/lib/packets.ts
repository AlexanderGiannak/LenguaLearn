import { z } from "zod";
import type { CandidateRow } from "./candidates.ts";
import {
  generatedWordSchema,
  shapeProblems,
  type GeneratedFile,
  type GeneratedWord,
} from "./generated.ts";
import { candidateMessage } from "./word-prompt.ts";

// Chat generation (owner, 2026-12-08): the same generation step as generate.mts, written by
// Claude in a chat or a Claude Code session instead of the paid API. A packet is one
// self-contained Markdown file (instructions, rules, schema, words) that anyone with
// Claude can run; the answers come back as JSON and `content:accept` checks them against
// the same schema and counts the API path uses before saving them to content/generated/.

/** The JSON schema of one answer, from the same Zod schema the API path enforces. */
export function answerJsonSchema(): unknown {
  return z.toJSONSchema(generatedWordSchema);
}

/** Splits words into packets of at most `size`, never mixing levels (each has its rules). */
export function groupIntoPackets(words: CandidateRow[], size: number): CandidateRow[][] {
  const packets: CandidateRow[][] = [];
  const byLevel = new Map<number, CandidateRow[]>();
  for (const w of [...words].sort((a, b) => a.rank - b.rank)) {
    const list = byLevel.get(w.level) ?? [];
    list.push(w);
    byLevel.set(w.level, list);
  }
  for (const list of byLevel.values()) {
    for (let i = 0; i < list.length; i += size) packets.push(list.slice(i, i + size));
  }
  return packets;
}

/**
 * One packet as Markdown. `problems` holds, for a word being redone, what the checks found
 * wrong with its last version, so the new one fixes it.
 */
export function packetMarkdown(opts: {
  name: string;
  words: CandidateRow[];
  system: string;
  promptVersion: string;
  problems?: Map<string, string[]>;
}): string {
  const { name, words, system } = opts;
  const level = words[0]!.level;
  const list = words.map((w) => `- \`${JSON.stringify(candidateMessage(w))}\``).join("\n");
  const redo = words
    .filter((w) => opts.problems?.get(w.lemma)?.length)
    .map(
      (w) =>
        `### ${w.lemma}\n\n` +
        opts
          .problems!.get(w.lemma)!
          .map((p) => `- ${p}`)
          .join("\n"),
    )
    .join("\n\n");
  return `# LenguaLearn word packet ${name}

Level ${level}, ${words.length} word${words.length === 1 ? "" : "s"}, prompt version ${opts.promptVersion}.

## What to do

Write the content for each word listed under "Words", following "Rules" exactly, and return
one JSON object per word that matches the JSON schema below. Work through the words one at a
time and take care: accuracy matters more than speed, and every answer is checked by code
and by a second model.

How to return the answers:

- **In a chat (claude.ai):** reply with one fenced \`\`\`json block per word, and nothing
  else between them. Each block is an object with one key, the word exactly as listed after
  "candidate", whose value is the answer: \`{"casa": { "lemmas": [...], "skipReason": null }}\`.
  The person running this pastes your whole reply into a file in
  \`content/packets/answers/\` (any name ending in .md).
- **In Claude Code in the LenguaLearn repo:** write each answer as soon as it is done to
  \`content/packets/answers/<word>.json\`, in the same one-key form, so nothing is lost if the
  session stops. Do not run any other command.

Every field must be present (use null or [] where the rules say to leave something out).
Exactly 4 examples and 2 misuses per sense, and exactly 3 distractors per example.
${redo ? `\n## Problems found in the last version\n\nThese words are being written again because the checks found the problems below. Write each one fresh, fixing them.\n\n${redo}\n` : ""}
## Rules

${system.trim()}

## JSON schema (one answer)

\`\`\`json
${JSON.stringify(answerJsonSchema())}
\`\`\`

## Words

${list}
`;
}

/**
 * Finds the answers in one returned file: either a JSON object, or text (a pasted chat
 * reply) with fenced json blocks. Each object maps a word to its answer.
 */
export function parseAnswerText(text: string): { answers: Map<string, unknown>; errors: string[] } {
  const answers = new Map<string, unknown>();
  const errors: string[] = [];
  const chunks: string[] = [];
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) chunks.push(trimmed);
  else {
    for (const m of trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)) chunks.push(m[1]!);
    if (chunks.length === 0) errors.push("no JSON object or ```json block found");
  }
  for (const chunk of chunks) {
    let value: unknown;
    try {
      value = JSON.parse(chunk);
    } catch {
      errors.push(`a block is not valid JSON: ${chunk.slice(0, 60)}…`);
      continue;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      errors.push("a block is not an object of word → answer");
      continue;
    }
    for (const [word, answer] of Object.entries(value)) answers.set(word, answer);
  }
  return { answers, errors };
}

/** Checks one answer as the API path does (schema, then counts). */
export function validateAnswer(
  answer: unknown,
): { ok: true; word: GeneratedWord } | { ok: false; problem: string } {
  const parsed = generatedWordSchema.safeParse(answer);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".") || "(answer)"}: ${i.message}`);
    return { ok: false, problem: `does not match the schema: ${issues.join("; ")}` };
  }
  const shape = shapeProblems(parsed.data);
  if (shape.length) return { ok: false, problem: `incomplete: ${shape.join("; ")}` };
  return { ok: true, word: parsed.data };
}

/** The content/generated/ file for a chat answer. It cost no API money, so usage is zero. */
export function chatGeneratedFile(opts: {
  candidate: CandidateRow;
  word: GeneratedWord;
  model: string;
  promptVersion: string;
  at: Date;
}): GeneratedFile {
  return {
    candidate: opts.candidate,
    model: opts.model,
    effort: "chat",
    promptVersion: opts.promptVersion,
    batch: false,
    source: "chat",
    generatedAt: opts.at.toISOString(),
    usage: { input_tokens: 0, output_tokens: 0 },
    costUsd: 0,
    output: opts.word,
  };
}

// Checks and saves the answers to word packets (see packets.mts): every file in
// content/packets/answers/, either JSON ({"word": answer, ...}) or a pasted chat reply with
// ```json blocks. Each answer must match the same schema and counts as an API answer; a good
// one is written to content/generated/ (replacing an older version of the word), a bad one
// is reported and stays missing, so the next `content:packets` run asks for it again.
// Processed files move to content/packets/answers/done/.
//
//   npm run content:accept
//   npm run content:accept -- --model claude-sonnet-5-5   # if the answers came from another model
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseCandidates } from "./lib/candidates.ts";
import { chatGeneratedFile, parseAnswerText, validateAnswer } from "./lib/packets.ts";
import { promptVersionOf } from "./lib/word-prompt.ts";

const root = new URL("../../content/", import.meta.url);
const dirs = {
  generated: new URL("generated/", root),
  answers: new URL("packets/answers/", root),
  done: new URL("packets/answers/done/", root),
};
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

const args = process.argv.slice(2);
const modelAt = args.indexOf("--model");
const model = modelAt >= 0 ? args[modelAt + 1]! : "claude-opus-5-5";

const candidates = parseCandidates(readFileSync(new URL("candidates.csv", root), "utf8"));
const byLemma = new Map(candidates.map((c) => [c.lemma, c]));
const promptVersion = promptVersionOf(
  readFileSync(new URL("prompts/generate-word.md", root), "utf8"),
  readFileSync(new URL("prompts/vocabulary-rule.md", root), "utf8"),
);

let saved = 0;
let skipped = 0;
const problems: string[] = [];
const files = readdirSync(dirs.answers, { withFileTypes: true }).filter(
  (f) => f.isFile() && !/ \d+(\.\w+)?$/.test(f.name) && !f.name.startsWith("."),
);
for (const f of files) {
  const path = new URL(f.name, dirs.answers);
  const { answers, errors } = parseAnswerText(readFileSync(path, "utf8"));
  for (const e of errors) problems.push(`${f.name}: ${e}`);
  for (const [word, answer] of answers) {
    const candidate = byLemma.get(word);
    if (!candidate) {
      problems.push(`${f.name}: "${word}" is not a word in content/candidates.csv`);
      continue;
    }
    const result = validateAnswer(answer);
    if (!result.ok) {
      problems.push(`${word}: ${result.problem}`);
      continue;
    }
    const file = chatGeneratedFile({
      candidate,
      word: result.word,
      model,
      promptVersion,
      at: new Date(),
    });
    writeFileSync(
      new URL(`${encodeURIComponent(word)}.json`, dirs.generated),
      JSON.stringify(file, null, 2) + "\n",
    );
    saved++;
    if (result.word.skipReason) skipped++;
  }
  renameSync(path, new URL(f.name, dirs.done));
}

console.log(
  `${files.length} answer files read: ${saved} words saved to content/generated/` +
    (skipped ? ` (${skipped} of them skipped as not worth a card)` : "") +
    ".",
);
for (const p of problems) console.log(`  not saved, will be asked again: ${p}`);
console.log("Next: `npm run content:check` (and --review), or content:packets for what is left.");

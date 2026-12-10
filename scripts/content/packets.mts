// Content pipeline step 2 without the API (owner, 2026-12-08): writes the words still to
// generate as packets, self-contained Markdown files that Claude can run in a chat or in a
// Claude Code session. The answers go to content/packets/answers/ and `content:accept`
// checks and saves them. Nothing is sent anywhere.
//
//   npm run content:packets -- --ranks 1-500               # packets of 5 words
//   npm run content:packets -- --ranks 1-500 --size 10     # bigger packets for Claude Code
//   npm run content:packets -- --ranks 1-500 --redo-failed # also rewrite words the checks failed
//   npm run content:packets -- --ranks 1-500 --redo-only   # only those, as redo-NNN.md, leaving
//                                                          # packet-NNN.md alone for agents still on them
//
// Run it again at any time (after a stop, or after accepting answers): it rebuilds the
// packets from what is still missing, so work resumes where it stopped. Words with an
// answer waiting in content/packets/answers/ are left out until it is accepted.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseCandidates } from "./lib/candidates.ts";
import type { GeneratedFile } from "./lib/generated.ts";
import { groupIntoPackets, packetMarkdown, parseAnswerText } from "./lib/packets.ts";
import { isCurrent, promptVersionOf, systemFor } from "./lib/word-prompt.ts";

const root = new URL("../../content/", import.meta.url);
const dirs = {
  generated: new URL("generated/", root),
  checked: new URL("checked/", root),
  packets: new URL("packets/", root),
  answers: new URL("packets/answers/", root),
};
mkdirSync(dirs.answers, { recursive: true });

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const size = Number(value("--size") ?? 5);
const redoOnly = args.includes("--redo-only");
const redoFailed = redoOnly || args.includes("--redo-failed");
const prefix = redoOnly ? "redo" : "packet";
const m = /^(\d+)-(\d+)$/.exec(value("--ranks") ?? "");
if (!m || !(size >= 1)) {
  console.error(
    "Usage: npm run content:packets -- --ranks 1-500 [--size 5] [--redo-failed | --redo-only]",
  );
  process.exit(1);
}
const [from, to] = [Number(m[1]), Number(m[2])];

const isOurs = (n: string) => !/ \d+(\.\w+)?$/.test(n); // iCloud "name 2.json" copies
const readJson = <T,>(url: URL) => JSON.parse(readFileSync(url, "utf8")) as T;
const fileName = (lemma: string) => `${encodeURIComponent(lemma)}.json`;

const candidates = parseCandidates(readFileSync(new URL("candidates.csv", root), "utf8"));
const prompt = readFileSync(new URL("prompts/generate-word.md", root), "utf8");
const vocabularyRule = readFileSync(new URL("prompts/vocabulary-rule.md", root), "utf8");
const promptVersion = promptVersionOf(prompt, vocabularyRule);

/** Words that already have an answer waiting to be accepted. */
const waiting = new Set<string>();
for (const name of readdirSync(dirs.answers, { withFileTypes: true })) {
  if (!name.isFile() || !isOurs(name.name)) continue;
  const { answers } = parseAnswerText(readFileSync(new URL(name.name, dirs.answers), "utf8"));
  for (const word of answers.keys()) waiting.add(word);
}

type Checked = { checkedAt: string; failures: { field: string; check: string; message: string }[] };

const todo = [];
const problems = new Map<string, string[]>();
for (const c of candidates.filter((c) => c.rank >= from && c.rank <= to)) {
  if (waiting.has(c.lemma)) continue;
  const genPath = new URL(fileName(c.lemma), dirs.generated);
  const file = existsSync(genPath) ? readJson<GeneratedFile>(genPath) : undefined;
  if (!isCurrent(file, c, promptVersion)) {
    if (!redoOnly) todo.push(c);
    continue;
  }
  if (!redoFailed || file!.output.skipReason) continue;
  const checkPath = new URL(fileName(c.lemma), dirs.checked);
  if (!existsSync(checkPath)) continue;
  const checked = readJson<Checked>(checkPath);
  // Only a check of this version of the word counts.
  if (checked.checkedAt < file!.generatedAt || checked.failures.length === 0) continue;
  todo.push(c);
  problems.set(
    c.lemma,
    checked.failures.map((f) => `${f.field} (${f.check}): ${f.message}`),
  );
}

for (const name of readdirSync(dirs.packets)) {
  if (new RegExp(`^${prefix}-\\d+\\.md$`).test(name)) rmSync(new URL(name, dirs.packets));
}
const packets = groupIntoPackets(todo, size);
packets.forEach((words, i) => {
  const name = String(i + 1).padStart(3, "0");
  writeFileSync(
    new URL(`${prefix}-${name}.md`, dirs.packets),
    packetMarkdown({
      name,
      words,
      system: systemFor(words[0]!.level, prompt, vocabularyRule, candidates),
      promptVersion,
      problems,
    }),
  );
});

console.log(
  `${todo.length} words to write (${problems.size} of them redone after failed checks), ` +
    `in ${packets.length} packets (${prefix}-NNN.md) in content/packets/.` +
    (waiting.size ? `\n${waiting.size} words have answers waiting: run content:accept.` : "") +
    (packets.length
      ? "\nRun each packet in Claude (paste it into a chat, or give it to Claude Code), put the" +
        "\nanswers in content/packets/answers/, then run `npm run content:accept`."
      : ""),
);

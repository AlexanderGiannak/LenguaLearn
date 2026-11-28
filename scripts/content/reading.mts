// Content pipeline step 8: reading practice. For one level, Claude writes short sentences and
// 3–5 sentence passages from the level's live words (plus at most two from the next level),
// tagging every word with the sense it uses; code checks each text, a model from another
// provider (OpenAI) reviews it, and the results go to content/import/ for content:upload.
//
//   npm run content:reading -- --level 1                    # estimate what level 1 still needs
//   npm run content:reading -- --level 1 --yes --budget 5   # write, check and review them
//   npm run content:reading -- https://lengualearn.com --level 1 --yes
//
// The app (default the local one) says which senses are live and which texts the level
// has; the script writes only what is missing (30 sentences and 15 passages per level
// unless --sentences or --passages say otherwise). Texts are written ahead of time and
// shared by everyone: only content goes to the AI providers, never student data. Like the
// other steps, nothing is sent without --yes, each text is saved as it arrives, and a run
// that stops (budget, out of credit) resumes when run again.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { PassageKind } from "../../lib/content/constants.ts";
import {
  checkText,
  DEFAULT_TARGET,
  generatedReadingSchema,
  normalizeText,
  passageKey,
  readingReviewFailures,
  readingReviewInput,
  readingReviewSchema,
  requestFor,
  TEXTS_PER_REQUEST,
  textsToUpload,
  toReadingImport,
  vocabularyLines,
  type ReadingFile,
  type VocabularySense,
} from "./lib/reading.ts";
import {
  costUsd,
  estimateRunUsd,
  formatUsd,
  isOutOfCredit,
  measureUsage,
  openAiUsage,
  type Usage,
} from "./lib/run.ts";
import { loadLemmaIndex } from "./lib/sources.ts";

const WRITER = "claude-opus-5-5";
const REVIEWER = "gpt-6.2-sol";
/** Until answers give a measurement: five tagged texts, with thinking. */
const DEFAULT_WRITER_OUTPUT = 8000;
const DEFAULT_REVIEW_INPUT = 1500;
const DEFAULT_REVIEW_OUTPUT = 2000;
const CONCURRENCY = 3;

// --- Arguments ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const valueFlags = new Set(["--level", "--budget", "--sentences", "--passages"]);
const baseUrl = (
  args.find((a, i) => !a.startsWith("--") && !valueFlags.has(args[i - 1] ?? "")) ??
  "http://localhost:3000"
).replace(/\/$/, "");
const yes = args.includes("--yes");
const level = Number(value("--level"));
const budget = Number(value("--budget") ?? "5");
const target: Record<PassageKind, number> = {
  sentence: Number(value("--sentences") ?? DEFAULT_TARGET.sentence),
  passage: Number(value("--passages") ?? DEFAULT_TARGET.passage),
};
if (!Number.isInteger(level) || level < 1) throw new Error("--level takes a level, such as 1");
if (!Number.isFinite(budget) || budget <= 0) throw new Error("--budget must be a positive number");
for (const n of Object.values(target))
  if (!Number.isInteger(n) || n < 0) throw new Error("--sentences and --passages take a count");

const token = process.env.ADMIN_API_TOKEN;
if (!token) {
  console.error("ADMIN_API_TOKEN is not set. Run `npm run admin:token` to make one.");
  process.exit(1);
}

// --- Files -------------------------------------------------------------------------------

const root = new URL("../../content/", import.meta.url);
const dirs = {
  texts: new URL(`reading/${level}/`, root),
  raw: new URL("raw/reading/", root),
  import: new URL("import/", root),
};
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
const prompt = readFileSync(new URL("prompts/generate-reading.md", root), "utf8");
const reviewInstructions = readFileSync(new URL("prompts/check-reading.md", root), "utf8");

const isOurs = (n: string) => n.endsWith(".json") && !/ \d+\.json$/.test(n);
const readJson = <T,>(url: URL) => JSON.parse(readFileSync(url, "utf8")) as T;
const textPath = (key: string) => new URL(`${key}.json`, dirs.texts);
const saveText = (f: ReadingFile) =>
  writeFileSync(textPath(f.key), JSON.stringify(f, null, 2) + "\n");
const local = new Map(
  readdirSync(dirs.texts)
    .filter(isOurs)
    .map((n) => readJson<ReadingFile>(new URL(n, dirs.texts)))
    .map((f) => [f.key, f]),
);

// --- What the level has ------------------------------------------------------------------

const res = await fetch(`${baseUrl}/api/admin/reading?level=${level}`, {
  headers: { authorization: `Bearer ${token}` },
});
if (!res.ok) throw new Error(`${baseUrl}/api/admin/reading: ${res.status} ${await res.text()}`);
const site = (await res.json()) as {
  senses: VocabularySense[];
  passages: { key: string; kind: PassageKind; text: string; status: string }[];
};
const senses = new Map(site.senses.map((s) => [s.key, s]));
const siteStatus = new Map(site.passages.map((p) => [p.key, p.status]));
// A text a reviewer rejected stays out of the count and the upload, but is never repeated.
const keep = [...local.values()].filter((f) => siteStatus.get(f.key) !== "retired");
// The upload files are rebuilt from what the site has now, before any way out of this
// script, so a stale file can never resend a text a reviewer has since fixed.
writeImport();
const known = site.senses.filter((s) => s.level <= level).length;
if (known === 0) {
  console.log(`Level ${level} has no live words on ${baseUrl} yet. Publish some first.`);
  process.exit(0);
}
const texts = new Set([
  ...site.passages.map((p) => p.text),
  ...[...local.values()].map((f) => f.text.text),
]);
const have = (kind: PassageKind) =>
  site.passages.filter((p) => p.kind === kind && p.status !== "retired").length +
  keep.filter((f) => f.kind === kind && !siteStatus.has(f.key)).length;
const missing = {
  sentence: Math.max(0, target.sentence - have("sentence")),
  passage: Math.max(0, target.passage - have("passage")),
};
type Job = { kind: PassageKind; count: number };
const jobs: Job[] = [];
for (const kind of ["sentence", "passage"] as const) {
  for (let left = missing[kind]; left > 0; left -= TEXTS_PER_REQUEST)
    jobs.push({ kind, count: Math.min(TEXTS_PER_REQUEST, left) });
}
const unreviewed = () => keep.filter((f) => !f.reviewedAt);

// --- Estimate ----------------------------------------------------------------------------

const anthropic = new Anthropic();
const openai = new OpenAI();
const system = prompt.replace("{{vocabulary}}", vocabularyLines(site.senses, level));
const rawUsages = (prefix: string) =>
  readdirSync(dirs.raw)
    .filter((n) => isOurs(n) && n.startsWith(prefix))
    .map((n) => readJson<{ usage?: Usage }>(new URL(n, dirs.raw)).usage)
    .filter((u): u is Usage => !!u);

function params(job: Job): Anthropic.MessageCreateParamsNonStreaming {
  const format = zodOutputFormat(generatedReadingSchema);
  return {
    model: WRITER,
    max_tokens: 32_000,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [
      {
        role: "user",
        content: requestFor({ level, kind: job.kind, count: job.count, avoid: [...texts] }),
      },
    ],
    output_config: { effort: "high", format: { type: format.type, schema: format.schema } },
  };
}

let writeEstimate = 0;
if (jobs.length > 0) {
  const first = params(jobs[0]!);
  const counted = await anthropic.messages.countTokens({
    model: WRITER,
    system: first.system,
    messages: first.messages,
  });
  const measured = measureUsage(rawUsages("write-"));
  writeEstimate = estimateRunUsd({
    model: WRITER,
    requests: jobs.length,
    inputTokensPerRequest: counted.input_tokens,
    outputTokensPerRequest: measured?.outputTokens ?? DEFAULT_WRITER_OUTPUT,
    cachedShare: measured?.cachedShare,
    batch: false,
  });
}
const measuredReview = measureUsage(rawUsages("review-"));
const reviewEstimate = estimateRunUsd({
  model: REVIEWER,
  requests: missing.sentence + missing.passage + unreviewed().length,
  inputTokensPerRequest: DEFAULT_REVIEW_INPUT,
  outputTokensPerRequest: measuredReview?.outputTokens ?? DEFAULT_REVIEW_OUTPUT,
  batch: false,
});
console.log(
  `Level ${level} on ${baseUrl}: ${known} live words. It has ${have("sentence")} of ${target.sentence} sentences and ${have("passage")} of ${target.passage} passages.` +
    `\nTo write: ${missing.sentence} sentences and ${missing.passage} passages (${jobs.length} requests to ${WRITER}); ` +
    `to review: those and ${unreviewed().length} unreviewed (${REVIEWER}).` +
    `\nEstimated cost: ${formatUsd(writeEstimate + reviewEstimate)} (budget ${formatUsd(budget)}).`,
);
if (writeEstimate + reviewEstimate > budget) {
  console.log("That is over the --budget. Nothing was sent.");
  writeImport();
  process.exit(0);
}
if (!yes) {
  if (jobs.length || unreviewed().length) console.log("Nothing was sent. Add --yes to start.");
  writeImport();
  process.exit(0);
}

// --- Write -------------------------------------------------------------------------------

let spent = 0;
let stop: "budget" | "credit" | null = null;
const problems: string[] = [];

function outOfCredit(): never {
  console.error(
    "\nThe AI provider says the account is out of credit. Everything finished so far is saved" +
      " in content/reading/.\nAdd credit, then run the same command again to carry on.",
  );
  writeImport();
  process.exit(2);
}

async function pool<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    while (queue.length && !stop) {
      const item = queue.shift()!;
      try {
        await work(item);
      } catch (err) {
        if (isOutOfCredit(err)) stop = "credit";
        else problems.push((err as Error).message);
      }
      if (spent > budget) stop ??= "budget";
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}

console.log("Loading Wiktionary...");
const { index: lexicon } = await loadLemmaIndex();

await pool(jobs, async (job) => {
  const message = await anthropic.beta.messages.create({
    ...params(job),
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  } as Anthropic.Beta.MessageCreateParamsNonStreaming);
  const stamp = new Date().toISOString();
  writeFileSync(
    new URL(`write-${level}-${stamp.replace(/[:.]/g, "-")}.json`, dirs.raw),
    JSON.stringify(message, null, 2),
  );
  spent += costUsd(WRITER, message.usage as Usage, false);
  const block = message.content.find((b) => b.type === "text");
  if (message.stop_reason !== "end_turn" || !block || block.type !== "text") {
    throw new Error(`a ${job.kind} request stopped with ${message.stop_reason}`);
  }
  const parsed = generatedReadingSchema.safeParse(JSON.parse(block.text));
  if (!parsed.success) throw new Error(`a ${job.kind} answer does not match the schema`);
  let saved = 0;
  for (const raw of parsed.data.texts.slice(0, job.count)) {
    const text = normalizeText(raw);
    const checked = checkText(text, {
      level,
      kind: job.kind,
      senses,
      lexicon,
      existing: texts,
    });
    if (checked.problems.length) {
      problems.push(`dropped "${text.text.slice(0, 50)}": ${checked.problems.join("; ")}`);
      continue;
    }
    texts.add(text.text);
    const f: ReadingFile = {
      key: passageKey(level, job.kind, text.text),
      level,
      kind: job.kind,
      generatedAt: stamp,
      text,
      tags: checked.tags,
      failures: checked.failures,
      reviewedAt: null,
    };
    saveText(f);
    keep.push(f);
    saved++;
  }
  console.log(`  ${saved} ${job.kind}s written (${formatUsd(spent)} so far)`);
});

// --- Review ------------------------------------------------------------------------------

if (!stop) {
  await pool(unreviewed(), async (f) => {
    const r = await openai.responses.parse({
      model: REVIEWER,
      instructions: reviewInstructions,
      input: JSON.stringify(readingReviewInput(f.text, f.kind, senses)),
      reasoning: { effort: "medium" },
      text: { format: zodTextFormat(readingReviewSchema, "reading_review") },
    });
    writeFileSync(new URL(`review-${f.key}.json`, dirs.raw), JSON.stringify(r, null, 2));
    if (r.usage) spent += costUsd(REVIEWER, openAiUsage(r.usage), false);
    if (!r.output_parsed) throw new Error(`no review for ${f.key}`);
    f.failures = [...f.failures, ...readingReviewFailures(f.text, r.output_parsed)];
    f.reviewedAt = new Date().toISOString();
    saveText(f);
  });
}

// --- Import file -------------------------------------------------------------------------

// Upload files hold only texts the site does not have yet (see textsToUpload). Old ones for
// the level are removed first, so content:upload never resends an uploaded text.
function toUpload() {
  return textsToUpload(keep, new Set(siteStatus.keys()), new Set(senses.keys()));
}

function writeImport(): void {
  for (const n of readdirSync(dirs.import)) {
    if (new RegExp(`^reading-${level}-\\d+\\.json$`).test(n)) rmSync(new URL(n, dirs.import));
  }
  const files = toUpload().upload;
  for (let i = 0; i < files.length; i += 200) {
    const path = new URL(`reading-${level}-${i / 200 + 1}.json`, dirs.import);
    writeFileSync(path, JSON.stringify(toReadingImport(files.slice(i, i + 200)), null, 2) + "\n");
  }
}

writeImport();
const { upload, waiting } = toUpload();
const clean = upload.filter((f) => f.reviewedAt && f.failures.length === 0).length;
console.log(
  `${formatUsd(spent)} spent. Level ${level} has ${upload.length} new texts ready to upload ` +
    `(${clean} passed every check; the rest arrive as drafts with what was found).` +
    "\nRun npm run content:upload to send them to the review tool.",
);
if (waiting.length) {
  console.log(
    `${waiting.length} written texts use a word that is not live on ${baseUrl} now; they are` +
      " uploaded once it is live again.",
  );
}
for (const p of problems) console.log(`  ${p}`);
if (stop === "budget")
  console.log(`Stopped at the --budget of ${formatUsd(budget)}. Run again to carry on.`);
if (stop === "credit") outOfCredit();

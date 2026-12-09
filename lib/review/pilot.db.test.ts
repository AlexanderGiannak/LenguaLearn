import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { importContent } from "@/lib/content/import";
import { importPayloadSchema } from "@/lib/content/import-schema";
import { getDb, getSql } from "@/lib/db/client";
import { audio, contentReport, example, lemma, reviewLog, sense, user } from "@/lib/db/schema";
import { REPORT_REASONS } from "./report-reasons";
import { pilotRows, publishPassedChecks, spotCheckSample } from "./pilot";

// TEST FIXTURE: the Spanish text below is test data, not content.

afterAll(async () => {
  await getSql().end();
});

const uniq = () => randomUUID().slice(0, 8);

async function makeUser(role: "admin" | "teacher" | "learner") {
  const id = `u${uniq()}`;
  await getDb()
    .insert(user)
    .values({ id, name: "Fixture", email: `${id}@example.com`, role, emailVerified: true });
  return { id, isAdmin: role === "admin" };
}

const senseInput = (key: string, gloss: string, status: "draft" | "ai_checked") => ({
  key,
  gloss,
  definition: "A fixture definition for this sense.",
  frequencyRank: 300,
  register: "neutral" as const,
  cognate: "none" as const,
  concreteness: "concrete" as const,
  status,
  examples: [
    {
      text: "El perro duerme en su cama.",
      surfaceForm: "perro",
      start: 3,
      end: 8,
      translation: "The dog sleeps in its bed.",
      distractors: ["gato", "libro", "río"],
      source: "ai" as const,
      audio: {
        fileKey: `audio/${key.replace(/\W/g, "-")}.mp3`,
        voiceId: "fixture",
        generatedAt: new Date().toISOString(),
      },
    },
  ],
});

/** One word with a sense that passed the checks and, optionally, one that failed. */
async function importWord(opts: { failedSense?: boolean } = {}) {
  const p = `p${uniq()}`;
  const senses = [senseInput(`${p}perro#noun#1`, "dog", "ai_checked")];
  if (opts.failedSense) senses.push(senseInput(`${p}perro#noun#2`, "hot dog", "draft"));
  const report = await importContent(
    getDb(),
    importPayloadSchema.parse({
      lemmas: [
        {
          key: `${p}perro#noun`,
          headword: "perro",
          partOfSpeech: "noun",
          gender: "m",
          frequencyRank: 300,
          status: opts.failedSense ? "draft" : "ai_checked",
          senses,
        },
      ],
    }),
  );
  const ids = report.rows.filter((r) => r.table === "sense").map((r) => r.id);
  return { passed: ids[0]!, failed: ids[1] };
}

async function statusesOf(senseId: number) {
  const [s] = await getDb().select().from(sense).where(eq(sense.id, senseId));
  const [l] = await getDb().select().from(lemma).where(eq(lemma.id, s!.lemmaId));
  const [x] = await getDb().select().from(example).where(eq(example.senseId, senseId));
  const [a] = await getDb().select().from(audio).where(eq(audio.exampleId, x!.id));
  return { sense: s!.status, lemma: l!.status, example: x!.status, audio: a!.status };
}

describe("the pilot rule", () => {
  it("is for the admin only", async () => {
    const teacher = await makeUser("teacher");
    await expect(publishPassedChecks(getDb(), teacher)).rejects.toMatchObject({ status: 403 });
  });

  it("puts a sense that passed the checks live, with its recordings, and logs why", async () => {
    const admin = await makeUser("admin");
    const { passed } = await importWord();
    // As content:audio attaches a new recording: a draft.
    const [x] = await getDb().select().from(example).where(eq(example.senseId, passed));
    await getDb().update(audio).set({ status: "draft" }).where(eq(audio.exampleId, x!.id));
    await publishPassedChecks(getDb(), admin);
    expect(await statusesOf(passed)).toEqual({
      sense: "live",
      lemma: "live",
      example: "live",
      audio: "live",
    });
    const [entry] = await getDb().select().from(reviewLog).where(eq(reviewLog.senseId, passed));
    expect(entry).toMatchObject({ action: "approve", reviewerId: admin.id });
    expect(entry!.reason).toContain("Pilot rule");
  });

  it("leaves a sense that failed a check for a person, but publishes its passing sibling", async () => {
    const admin = await makeUser("admin");
    const { passed, failed } = await importWord({ failedSense: true });
    expect((await statusesOf(passed)).lemma).toBe("draft");
    await publishPassedChecks(getDb(), admin);
    expect(await statusesOf(passed)).toMatchObject({ sense: "live", lemma: "live" });
    expect(await statusesOf(failed!)).toMatchObject({ sense: "draft", example: "draft" });
  });

  it("leaves a sense learners reported for a person", async () => {
    const admin = await makeUser("admin");
    const learner = await makeUser("learner");
    const { passed } = await importWord();
    await getDb()
      .insert(contentReport)
      .values({ senseId: passed, reporterId: learner.id, reason: REPORT_REASONS[0] });
    await publishPassedChecks(getDb(), admin);
    expect((await statusesOf(passed)).sense).toBe("ai_checked");
  });

  it("samples only senses that passed, the same list all day", async () => {
    await importWord();
    const a = await spotCheckSample(getDb(), 5);
    const b = await spotCheckSample(getDb(), 5);
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
    for (const r of a) {
      const [s] = await getDb().select().from(sense).where(eq(sense.id, r.senseId));
      expect(s!.status).toBe("ai_checked");
    }
  });
});

describe("pilotRows", () => {
  const row = (table: "example" | "audio" | "lemma" | "image", from: "draft" | "ai_checked") => ({
    table,
    id: 1,
    to: "approved" as const,
    from,
  });

  it("never approves a person's draft edit or a failed example", () => {
    expect(pilotRows("live", [row("example", "draft")])).toEqual([]);
    expect(pilotRows("ai_checked", [row("example", "draft")])).toEqual([]);
  });

  it("approves new media on a live sense, but a draft lemma only with a passing sense", () => {
    expect(pilotRows("live", [row("audio", "draft"), row("image", "draft")])).toHaveLength(2);
    expect(pilotRows("live", [row("lemma", "draft")])).toEqual([]);
    expect(pilotRows("ai_checked", [row("lemma", "draft")])).toHaveLength(1);
  });
});

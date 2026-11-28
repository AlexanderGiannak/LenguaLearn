import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importContent } from "@/lib/content/import";
import { importPayloadSchema } from "@/lib/content/import-schema";
import { applyStatusChanges } from "@/lib/content/status-changes";
import { getDb, getSql } from "@/lib/db/client";
import { issuedQuestion, learnerProfile, sense, studyRequest, user } from "@/lib/db/schema";
import { abilityForLevel } from "@/lib/engine/ability";
import { ENGINE_CONFIG } from "@/lib/engine/config";
import { clearTrainingContentCache } from "./content";
import { addToStudy, markRead, readingList, readingText } from "./reading";
import * as svc from "./service";
import { getProfile } from "./store";
import type { IssuedPayload } from "./types";

// TEST FIXTURE: the Spanish texts below are test data, not content. They use the 40 seed
// words (fixtures/content/seed-40.json).

const tag = `t${randomUUID().slice(0, 6)}`;
const ids: Record<string, number> = {};

async function publish(rows: { table: string; id: number; status: string }[]) {
  const steps: Record<string, ("approved" | "live")[]> = {
    ai_checked: ["approved", "live"],
    approved: ["live"],
  };
  const changes = rows.flatMap((r) =>
    (steps[r.status] ?? []).map((to) => ({ table: r.table as "sense", id: r.id, to })),
  );
  if (changes.length) await applyStatusChanges(getDb(), changes);
}

beforeAll(async () => {
  const seed = importPayloadSchema.parse(
    JSON.parse(readFileSync("fixtures/content/seed-40.json", "utf8")),
  );
  await publish((await importContent(getDb(), seed)).rows);
  const fn = { untaught: "function" as const };
  const texts = importPayloadSchema.parse({
    lemmas: [],
    passages: [
      {
        key: `${tag}-1-s-casa`,
        kind: "sentence",
        level: 1,
        text: "La casa grande.",
        translation: "The big house.",
        words: [fn, { sense: "casa#noun#1" }, { sense: "grande#adjective#1" }],
        source: "ai",
        status: "ai_checked",
      },
      {
        key: `${tag}-2-s-lapiz`,
        kind: "sentence",
        level: 2,
        text: "El lápiz grande.",
        translation: "The big pencil.",
        words: [fn, { sense: "lápiz#noun#1" }, { sense: "grande#adjective#1" }],
        source: "ai",
        status: "ai_checked",
      },
    ],
  });
  const report = await importContent(getDb(), texts);
  await publish(report.rows);
  for (const r of report.rows) ids[r.key!.split("-").pop()!] = r.id;
  const senses = await getDb()
    .select({ id: sense.id, key: sense.key })
    .from(sense)
    .where(inArray(sense.key, ["lápiz#noun#1", "casa#noun#1"]));
  for (const s of senses) ids[s.key] = s.id;
  clearTrainingContentCache();
});

afterAll(async () => {
  await getSql().end();
});

async function learner(level: number): Promise<string> {
  const id = `test-${randomUUID()}`;
  await getDb()
    .insert(user)
    .values({ id, name: id, email: `${id}@learners.invalid`, role: "learner" });
  await getProfile(getDb(), id);
  await getDb()
    .update(learnerProfile)
    .set({ startLevel: level, ability: abilityForLevel(level) })
    .where(eq(learnerProfile.userId, id));
  return id;
}

describe("the reading list", () => {
  it("stays closed below the minimum level", async () => {
    const r = await readingList(await learner(1));
    expect(r).toMatchObject({ unlocked: false, minLevel: ENGINE_CONFIG.reading.minLevel });
  });

  it("offers only texts where the learner knows enough of the words", async () => {
    const u = await learner(2);
    const r = await readingList(u);
    if (!r.unlocked) throw new Error("expected reading to be open");
    const offered = r.texts.map((t) => t.id);
    // Level-1 words are below where the learner placed, so they count as known.
    expect(offered).toContain(ids.casa);
    // "lápiz" is level 3 and unstudied: 2 of 3 words known is under the bar.
    expect(offered).not.toContain(ids.lapiz);
  });

  it("marks a text read, and lists unread texts first", async () => {
    const u = await learner(2);
    await markRead(u, ids.casa!);
    await markRead(u, ids.casa!);
    const r = await readingList(u);
    if (!r.unlocked) throw new Error("expected reading to be open");
    expect(r.texts.find((t) => t.id === ids.casa)?.read).toBe(true);
    const firstRead = r.texts.findIndex((t) => t.read);
    expect(r.texts.slice(firstRead).every((t) => t.read)).toBe(true);
  });
});

describe("reading a text and adding words to study", () => {
  it("shows which words are new, and adds one to study once", async () => {
    const u = await learner(2);
    const t = await readingText(u, ids.lapiz!);
    expect(t.words.map((w) => w.known)).toEqual([true, false, true]);
    expect(await addToStudy(u, ids.lapiz!, ids["lápiz#noun#1"]!)).toEqual({
      added: true,
      studying: true,
    });
    expect((await addToStudy(u, ids.lapiz!, ids["lápiz#noun#1"]!)).added).toBe(false);
    expect((await readingText(u, ids.lapiz!)).words[1]!.studying).toBe(true);
  });

  it("refuses a word that is not in the text, and too many waiting words", async () => {
    const u = await learner(2);
    await expect(addToStudy(u, ids.lapiz!, ids["casa#noun#1"]!)).rejects.toMatchObject({
      status: 404,
    });
    const others = await getDb()
      .select({ id: sense.id })
      .from(sense)
      .where(eq(sense.status, "live"))
      .limit(ENGINE_CONFIG.reading.maxStudyRequests + 1);
    const fill = others
      .map((s) => s.id)
      .filter((id) => id !== ids["lápiz#noun#1"])
      .slice(0, ENGINE_CONFIG.reading.maxStudyRequests);
    await getDb()
      .insert(studyRequest)
      .values(fill.map((senseId) => ({ userId: u, senseId })));
    await expect(addToStudy(u, ids.lapiz!, ids["lápiz#noun#1"]!)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("teaches a requested word before the frequency order", async () => {
    const u = await learner(2);
    await addToStudy(u, ids.lapiz!, ids["lápiz#noun#1"]!);
    const { screen } = await svc.startSession(u, { audio: false });
    const first =
      screen.kind === "intro"
        ? screen.word.senseId
        : screen.kind === "question"
          ? (
              (
                await getDb().select().from(issuedQuestion).where(eq(issuedQuestion.id, screen.id))
              )[0]!.payload as IssuedPayload
            ).senseId
          : null;
    expect(first).toBe(ids["lápiz#noun#1"]);
  });
});

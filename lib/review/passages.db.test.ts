import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { ImportError, importContent } from "@/lib/content/import";
import { importPayloadSchema, type ImportPayloadInput } from "@/lib/content/import-schema";
import { applyStatusChanges, StatusChangeError } from "@/lib/content/status-changes";
import { getDb, getSql } from "@/lib/db/client";
import { BadRequest } from "@/lib/http/handler";
import {
  contentRevision,
  lemma,
  passage,
  passageWord,
  reviewLog,
  sense,
  user,
} from "@/lib/db/schema";
import type { Reviewer } from "./access";
import { servablePassage } from "@/lib/content/passages";
import { approvePassage, editPassage, passageForReview, rejectPassage } from "./passages";
import { approveSense, publishApproved } from "./service";

// TEST FIXTURE: the Spanish text below is test data, not content.

afterAll(async () => {
  await getSql().end();
});

const uniq = () => randomUUID().slice(0, 8);

async function makeReviewer(isAdmin: boolean): Promise<Reviewer> {
  const id = `u${uniq()}`;
  await getDb()
    .insert(user)
    .values({
      id,
      name: "Reviewer",
      email: `${id}@example.com`,
      role: isAdmin ? "admin" : "teacher",
      emailVerified: true,
      canReview: true,
    });
  return { id, isAdmin };
}

type Lemma = ImportPayloadInput["lemmas"][number];
const word = (p: string, headword: string, rank: number, gloss: string): Lemma => ({
  key: `${p}${headword}#noun`,
  headword,
  partOfSpeech: "noun",
  gender: "m",
  frequencyRank: rank,
  status: "ai_checked",
  senses: [
    {
      key: `${p}${headword}#noun#1`,
      gloss,
      definition: "A fixture sense.",
      frequencyRank: rank,
      register: "neutral",
      cognate: "none",
      concreteness: "concrete",
      status: "ai_checked",
    },
  ],
});

/** Two level-1 senses and three level-3 ones, and a level-1 passage using the first two. */
async function setup() {
  const p = `p${uniq()}`;
  const lemmas = [
    word(p, "perro", 10, "dog"),
    word(p, "gato", 20, "cat"),
    word(p, "zorro", 1100, "fox"),
    word(p, "lobo", 1200, "wolf"),
    word(p, "oso", 1300, "bear"),
  ];
  await importContent(getDb(), importPayloadSchema.parse({ lemmas }));
  const s = (h: string) => ({ sense: `${p}${h}#noun#1` });
  const fn = { untaught: "function" as const };
  const sentence = {
    key: `${p}-1-s-1`,
    kind: "sentence" as const,
    level: 1,
    text: "El perro y el gato.",
    translation: "The dog and the cat.",
    words: [fn, s("perro"), fn, fn, s("gato")],
    source: "ai" as const,
    status: "ai_checked" as const,
  };
  return { p, s, fn, sentence };
}

const load = (passages: unknown[]) =>
  importContent(getDb(), importPayloadSchema.parse({ lemmas: [], passages }));

const statusOf = async (id: number) =>
  (await getDb().select({ s: passage.status }).from(passage).where(eq(passage.id, id)))[0]!.s;

describe("importing passages", () => {
  it("stores each word's tag at its place in the text", async () => {
    const { sentence } = await setup();
    const report = await load([sentence]);
    const id = report.rows.find((r) => r.table === "passage")!.id;
    const v = await passageForReview(getDb(), id);
    expect(v.words.map((w) => w.surface)).toEqual(["El", "perro", "y", "el", "gato"]);
    expect(v.words.map((w) => w.gloss ?? w.untaught)).toEqual([
      "function",
      "dog",
      "function",
      "function",
      "cat",
    ]);
    expect(v.status).toBe("ai_checked");
  });

  it("refuses unknown senses and more than two above the level", async () => {
    const { s, fn, sentence } = await setup();
    await expect(
      load([{ ...sentence, words: [fn, { sense: "nadax#noun#1" }, fn, fn, s("gato")] }]),
    ).rejects.toBeInstanceOf(ImportError);
    await expect(
      load([
        {
          ...sentence,
          text: "El zorro, el lobo y el oso.",
          words: [fn, s("zorro"), fn, s("lobo"), fn, fn, s("oso")],
        },
      ]),
    ).rejects.toThrow(/3 senses above level 1/);
  });

  it("refuses tags that do not match the words", () => {
    const parsed = importPayloadSchema.safeParse({
      lemmas: [],
      passages: [
        {
          key: "x-1-s-1",
          kind: "sentence",
          level: 1,
          text: "El perro.",
          translation: "The dog.",
          words: [{ untaught: "function" }],
          source: "ai",
          status: "draft",
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("treats a changed tag as a change, and keeps a rejected passage rejected", async () => {
    const { s, fn, sentence } = await setup();
    const id = (await load([sentence])).rows[0]!.id;
    const again = await load([sentence]);
    expect(again.rows[0]!.action).toBe("unchanged");

    const retagged = await load([{ ...sentence, words: [fn, s("perro"), fn, fn, s("perro")] }]);
    expect(retagged.rows[0]!.action).toBe("updated");
    const revisions = await getDb()
      .select()
      .from(contentRevision)
      .where(and(eq(contentRevision.tableName, "passage"), eq(contentRevision.rowId, id)));
    expect(revisions).toHaveLength(1);

    await rejectPassage(getDb(), await makeReviewer(false), id, "Unnatural word order.");
    expect(await statusOf(id)).toBe("retired");
    await load([{ ...sentence, words: [fn, s("perro"), fn, fn, s("perro")] }]);
    expect(await statusOf(id)).toBe("retired");
  });
});

describe("reviewing and publishing passages", () => {
  it("publishes a passage only once every word it uses is live", async () => {
    const { sentence } = await setup();
    const id = (await load([sentence])).rows[0]!.id;
    const reviewer = await makeReviewer(false);
    const admin = await makeReviewer(true);
    await approvePassage(getDb(), reviewer, id);
    expect(await statusOf(id)).toBe("approved");

    // Its senses are still ai_checked: the passage waits.
    await publishApproved(getDb(), admin);
    expect(await statusOf(id)).toBe("approved");
    await expect(
      applyStatusChanges(getDb(), [{ table: "passage", id, to: "live" }]),
    ).rejects.toBeInstanceOf(StatusChangeError);

    const senseIds = (
      await getDb()
        .select({ senseId: passageWord.senseId })
        .from(passageWord)
        .where(eq(passageWord.passageId, id))
    )
      .map((r) => r.senseId)
      .filter((x): x is number => x !== null);
    for (const senseId of new Set(senseIds)) await approveSense(getDb(), reviewer, senseId);
    const result = await publishApproved(getDb(), admin);
    expect(result.passages).toBeGreaterThanOrEqual(1);
    expect(await statusOf(id)).toBe("live");
  });

  it("holds a live passage back while one of its senses is not live", async () => {
    const { sentence } = await setup();
    const id = (await load([sentence])).rows[0]!.id;
    const reviewer = await makeReviewer(false);
    const admin = await makeReviewer(true);
    const senseIds = [
      ...new Set(
        (
          await getDb()
            .select({ senseId: passageWord.senseId })
            .from(passageWord)
            .where(eq(passageWord.passageId, id))
        ).flatMap((r) => (r.senseId ? [r.senseId] : [])),
      ),
    ];
    for (const s of senseIds) await approveSense(getDb(), reviewer, s);
    await approvePassage(getDb(), reviewer, id);
    await publishApproved(getDb(), admin);
    const servable = async () =>
      (
        await getDb()
          .select({ id: passage.id })
          .from(passage)
          .where(and(eq(passage.id, id), servablePassage()))
      ).length === 1;
    expect(await servable()).toBe(true);

    // A sense leaves live (retired here; an edit sending it back to review is the same): the
    // text is held back but stays live.
    await applyStatusChanges(getDb(), [{ table: "sense", id: senseIds[0]!, to: "retired" }]);
    expect(await statusOf(id)).toBe("live");
    expect(await servable()).toBe(false);
    // Revived and reviewed again, it comes back by itself.
    await applyStatusChanges(getDb(), [{ table: "sense", id: senseIds[0]!, to: "draft" }]);
    await approveSense(getDb(), reviewer, senseIds[0]!);
    await publishApproved(getDb(), admin);
    expect(await servable()).toBe(true);

    // The same when only a word's lemma leaves live (a re-import sends it back to draft while
    // its sense stays live): learners never see a word whose lemma is not live.
    const [row] = await getDb()
      .select({ lemmaId: sense.lemmaId })
      .from(sense)
      .where(eq(sense.id, senseIds[0]!));
    const lemmaId = row!.lemmaId;
    await getDb().update(lemma).set({ status: "draft" }).where(eq(lemma.id, lemmaId));
    expect(await servable()).toBe(false);
    await getDb().update(lemma).set({ status: "live" }).where(eq(lemma.id, lemmaId));
    expect(await servable()).toBe(true);
  });

  it("saves a fixed translation as a draft and refuses a stale save", async () => {
    const { sentence } = await setup();
    const id = (await load([sentence])).rows[0]!.id;
    const reviewer = await makeReviewer(false);
    const v = await passageForReview(getDb(), id);
    const loadedAt = v.updatedAt.toISOString();

    const r = await editPassage(getDb(), reviewer, id, {
      loadedAt,
      translation: "The dog and the cat!",
    });
    expect(r.changed).toBe(true);
    expect(await statusOf(id)).toBe("draft");
    await expect(
      editPassage(getDb(), reviewer, id, { loadedAt, translation: "Again." }),
    ).rejects.toMatchObject({ status: 409 });

    const log = await getDb().select().from(reviewLog).where(eq(reviewLog.passageId, id));
    expect(log.map((l) => l.action)).toEqual(["edit"]);
  });

  it("checks a passage's question when it is edited", async () => {
    const { s, fn, p } = await setup();
    const text = "El perro come. El gato duerme. El perro y el gato juegan.";
    // Every word needs a tag; the verbs borrow the nouns' senses to keep the fixture small.
    const tags = [
      fn,
      s("perro"),
      s("perro"),
      fn,
      s("gato"),
      s("gato"),
      fn,
      s("perro"),
      fn,
      fn,
      s("gato"),
      s("gato"),
    ];
    const id = (
      await load([
        {
          key: `${p}-1-p-1`,
          kind: "passage",
          level: 1,
          text,
          translation: "The dog eats. The cat sleeps. The dog and the cat play.",
          question: {
            prompt: "What does the cat do?",
            options: ["It sleeps.", "It eats.", "It runs.", "It sings."],
            answer: 0,
          },
          words: tags,
          source: "ai",
          status: "ai_checked",
        },
      ])
    ).rows[0]!.id;
    const v = await passageForReview(getDb(), id);
    await expect(
      editPassage(getDb(), await makeReviewer(false), id, {
        loadedAt: v.updatedAt.toISOString(),
        translation: v.translation,
        question: { prompt: "What?", options: ["A.", "A.", "B.", "C."], answer: 1 },
      }),
    ).rejects.toBeInstanceOf(BadRequest);
  });
});

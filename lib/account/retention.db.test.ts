import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importContent } from "@/lib/content/import";
import { importPayloadSchema } from "@/lib/content/import-schema";
import { getDb, getSql } from "@/lib/db/client";
import { studySession, user } from "@/lib/db/schema";
import { clearOldTypedAnswers, RETENTION } from "./retention";

// TEST FIXTURE: the Spanish text below is test data, not content.
//
// The 90-day typed-answer purge. The scheduled student purge is tested through the admin
// API's wrapper in lib/auth/flows.db.test.ts. Answers are dated in a far-past year so the
// purge's cutoff, moved to just around them, touches no other test's rows.

const DAY = 86_400_000;
const AT = new Date(`${1900 + Math.floor(Math.random() * 50)}-06-01T12:00:00Z`);
let userId = "";
let ids: number[] = [];

beforeAll(async () => {
  const p = `rt${randomUUID().slice(0, 6)}`;
  const report = await importContent(
    getDb(),
    importPayloadSchema.parse({
      lemmas: [
        {
          key: `${p}#noun`,
          headword: p,
          partOfSpeech: "noun",
          gender: "m",
          frequencyRank: 40_001,
          status: "ai_checked",
          senses: [
            {
              key: `${p}#noun#1`,
              gloss: "fixture",
              definition: "A fixture word for the retention test.",
              frequencyRank: 40_001,
              register: "neutral",
              cognate: "none",
              concreteness: "concrete",
              status: "ai_checked",
              examples: [],
            },
          ],
        },
      ],
    }),
  );
  const senseId = report.rows.find((r) => r.table === "sense")!.id;
  userId = `rt${randomUUID().slice(0, 8)}`;
  await getDb()
    .insert(user)
    .values({ id: userId, name: userId, email: `${userId}@learners.invalid`, role: "learner" });
  const [s] = await getDb()
    .insert(studySession)
    .values({ userId, plannedMinutes: 5, state: {}, audio: false })
    .returning({ id: studySession.id });
  const rows = await getSql()<{ id: number }[]>`
    insert into answer_event (client_answer_id, user_id, sense_id, study_session_id,
      question_type, typed_text, grade, correct, fsrs_params_version, client_response_ms,
      server_issued_at, server_received_at, app_version)
    select gen_random_uuid(), ${userId}, ${senseId}, ${s!.id}, 'type_word', 'fixture',
      'right', true, 'fixture', 4000, ${AT.toISOString()}::timestamptz - interval '4 seconds',
      ${AT.toISOString()}::timestamptz + make_interval(days => g), 'test'
    from generate_series(0, 1) g
    returning id`;
  ids = rows.map((r) => r.id);
});

afterAll(async () => {
  await getSql().end();
});

describe("clearOldTypedAnswers", () => {
  it("clears typed answers past the limit and keeps newer ones and the grading", async () => {
    const sql = getSql();
    // 90 days and 12 hours after the first answer: only the first is past the limit.
    const now = new Date(AT.getTime() + RETENTION.typedTextDays * DAY + DAY / 2);
    expect(await clearOldTypedAnswers(sql, now)).toBeGreaterThanOrEqual(1);
    const rows = await sql<{ id: number; typed_text: string | null; grade: string }[]>`
      select id, typed_text, grade from answer_event where id in ${sql(ids)} order by id`;
    expect(rows.map((r) => r.typed_text)).toEqual([null, "fixture"]);
    expect(rows.map((r) => r.grade)).toEqual(["right", "right"]);
  });
});

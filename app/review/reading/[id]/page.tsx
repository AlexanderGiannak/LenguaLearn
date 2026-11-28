import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/lib/db/client";
import { HttpError } from "@/lib/http/handler";
import { reviewerPage } from "@/lib/review/page-gate";
import { passageForReview, passageQueue } from "@/lib/review/passages";
import { PassageEditor } from "./passage-editor";

export const metadata: Metadata = {
  title: "Review a reading passage · LenguaLearn",
  robots: { index: false },
};

export default function PassagePage({ params }: PageProps<"/review/reading/[id]">) {
  return (
    <Suspense>
      <Passage params={params} />
    </Suspense>
  );
}

async function Passage({ params }: Pick<PageProps<"/review/reading/[id]">, "params">) {
  const { id: raw } = await params;
  await reviewerPage(`/review/reading/${raw}`);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) notFound();
  const db = getDb();
  const p = await passageForReview(db, id).catch((e: unknown) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const queue = await passageQueue(db);
  const next = queue.find((r) => r.id !== id && r.status !== "approved");
  return (
    <PassageEditor
      data={{
        id: p.id,
        kind: p.kind,
        level: p.level,
        status: p.status,
        loadedAt: p.updatedAt.toISOString(),
        text: p.text,
        translation: p.translation,
        question:
          p.question && p.options && p.answer !== null
            ? { prompt: p.question, options: p.options, answer: p.answer }
            : null,
        words: p.words.map((w) => ({
          start: w.start,
          end: w.end,
          untaught: w.untaught,
          senseId: w.senseId,
          headword: w.headword,
          gloss: w.gloss,
          level: w.level,
          live: w.senseStatus === "live",
        })),
        notes: p.checkNotes?.failures ?? [],
        lastReject: p.lastReject?.reason ?? null,
        nextId: next?.id ?? null,
      }}
    />
  );
}

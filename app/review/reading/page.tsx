import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { muted, Page } from "@/app/_components/ui";
import { getDb } from "@/lib/db/client";
import { reviewerPage } from "@/lib/review/page-gate";
import { passageQueue } from "@/lib/review/passages";

// Reading practice waiting for review (spec: Content pipeline, step 8). Content only.

export const metadata: Metadata = {
  title: "Review reading · LenguaLearn",
  robots: { index: false },
};

const STATUS_LABEL = {
  ai_checked: "passed the AI check",
  draft: "flagged",
  approved: "approved",
} as Record<string, string>;

export default function ReadingQueuePage() {
  return (
    <Suspense>
      <ReadingQueue />
    </Suspense>
  );
}

async function ReadingQueue() {
  await reviewerPage("/review/reading");
  const rows = await passageQueue(getDb());
  const waiting = rows.filter((r) => r.status !== "approved").length;
  return (
    <Page title="Reading practice" back={{ href: "/review", label: "Review queue" }}>
      <p className={muted}>
        Sentences and short passages for learners who know most of a level. Check that the Spanish
        is natural, that each word is linked to the meaning it really has, and the translation and
        question. {waiting} waiting, {rows.length - waiting} approved and waiting to publish.
      </p>
      {rows.length === 0 ? (
        <p className={muted}>Nothing here.</p>
      ) : (
        <ul className="card divide-y-2 divide-ink-100 overflow-hidden dark:divide-ink-800">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                href={`/review/reading/${r.id}`}
                className="flex min-h-14 flex-col gap-1 px-4 py-2 hover:bg-ink-50 dark:hover:bg-ink-900"
              >
                <span lang="es" className="line-clamp-2">
                  {r.text}
                </span>
                <span className={`text-sm ${muted}`}>
                  Level {r.level} {r.kind} · {STATUS_LABEL[r.status]}
                  {r.failures > 0 &&
                    ` · ${r.failures} check ${r.failures === 1 ? "note" : "notes"}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

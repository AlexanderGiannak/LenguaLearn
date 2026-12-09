import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { link, muted } from "@/app/_components/styles";
import { getDb } from "@/lib/db/client";
import { reviewerPage } from "@/lib/review/page-gate";
import { SPOT_CHECK_SIZE, spotCheckSample } from "@/lib/review/pilot";

// The pilot rule's spot check (owner, 2026-12-08): before publishing what passed the AI
// checks without review, read a random sample of it. The sample stays the same all day.

export const metadata: Metadata = { title: "Spot check · LenguaLearn", robots: { index: false } };

export default function SpotCheckPage() {
  return (
    <Suspense>
      <SpotCheck />
    </Suspense>
  );
}

async function SpotCheck() {
  await reviewerPage("/review/spot-check");
  const rows = await spotCheckSample(getDb());
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10">
      <Link href="/review" className={link}>
        ← Review
      </Link>
      <h1 className="text-3xl font-extrabold tracking-tight">Spot check</h1>
      <p className={muted}>
        {SPOT_CHECK_SIZE} random senses that passed the automatic checks and the AI review. Open
        each one and read it as a student would. Fix or reject anything wrong; count how many had a
        real problem. If it is rare, publish what passed from the review page. The list stays the
        same until midnight (UTC).
      </p>
      {rows.length === 0 ? (
        <p className={muted}>Nothing has passed the checks and is waiting.</p>
      ) : (
        <ol className="card divide-y-2 divide-ink-100 overflow-hidden dark:divide-ink-800">
          {rows.map((r, i) => (
            <li key={r.senseId}>
              <Link
                href={`/review/${r.senseId}`}
                className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 px-4 py-2 hover:bg-ink-50 dark:hover:bg-ink-900"
              >
                <span>
                  <span className={`mr-2 ${muted}`}>{i + 1}.</span>
                  <span lang="es" className="font-semibold">
                    {r.headword}
                  </span>{" "}
                  <span className={muted}>{r.gloss}</span>
                </span>
                <span className={`text-sm ${muted}`}>Level {r.level}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { focusRing, link, muted } from "@/app/_components/styles";
import { learnerPage } from "@/lib/train/page-gate";
import { readingList } from "@/lib/train/reading";

export const metadata: Metadata = { title: "Reading · LenguaLearn" };

export default function ReadPage() {
  return (
    <Suspense>
      <Read />
    </Suspense>
  );
}

async function Read() {
  const u = await learnerPage("/read");
  const r = await readingList(u.id);
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10">
      <Link href="/home" className={`${link} self-start text-sm`}>
        ← Home
      </Link>
      <h1 className="text-3xl font-extrabold tracking-tight">Reading</h1>
      {!r.unlocked ? (
        <p className={muted}>
          Reading opens at level {r.minLevel}, once you know enough words to read whole sentences.
          You&apos;re at level {r.level}: keep training and it will appear here.
        </p>
      ) : r.texts.length === 0 ? (
        <p className={muted}>
          No texts yet where you know nearly every word. Train a little more and check back.
        </p>
      ) : (
        <>
          <p className={muted}>
            Short texts where you already know nearly every word. Reading doesn&apos;t count toward
            your weekly minutes.
          </p>
          <ul className="card divide-y-2 divide-ink-100 overflow-hidden dark:divide-ink-800">
            {r.texts.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/read/${t.id}`}
                  className={`flex min-h-14 flex-col gap-1 px-4 py-3 hover:bg-ink-50 dark:hover:bg-ink-900 ${focusRing}`}
                >
                  <span lang="es" className="line-clamp-2 text-lg">
                    {t.text}
                  </span>
                  <span className={`text-sm ${muted}`}>
                    {t.kind === "passage" ? "Passage" : "Sentence"} · level {t.level} · you know{" "}
                    {Math.floor(t.coverage * 100)}% of the words{t.read ? " · read" : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

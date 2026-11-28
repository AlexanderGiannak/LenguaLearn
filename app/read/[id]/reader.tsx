"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, ErrorText, focusRing, link, muted, postJson } from "@/app/_components/ui";
import type { ReadingText } from "@/lib/train/reading";

// The reader (spec: Content pipeline, step 8). Tap a word to see its meaning; new words can
// be added to study. A passage ends with one comprehension question, checked here in the
// browser: reading gives no ratings, and the answer is never sent to the server.

type Word = ReadingText["words"][number];

export function Reader({ data }: { data: ReadingText }) {
  const [open, setOpen] = useState<number | null>(null);
  const [studying, setStudying] = useState<Set<number>>(
    () => new Set(data.words.flatMap((w) => (w.studying && w.senseId ? [w.senseId] : []))),
  );
  const [choice, setChoice] = useState<number | null>(null);
  const [done, setDone] = useState(data.read);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const newWords = [
    ...new Map(
      data.words.filter((w) => !w.known && w.senseId !== null).map((w) => [w.senseId!, w]),
    ).values(),
  ];
  const shown = open !== null ? data.words[open] : null;

  async function study(w: Word) {
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/read/${data.id}/study`, { senseId: w.senseId });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setStudying(new Set([...studying, w.senseId!]));
  }

  async function finish() {
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/read/${data.id}`, {});
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setDone(true);
  }

  // The text, with each linked word a button of at least 44×44px (short words get a little
  // space around them; the 48px line height holds the height). Each word is kept on one line
  // with the punctuation touching it ("¿", "mesa."): a browser may otherwise break the line
  // right after a button.
  const parts: React.ReactNode[] = [];
  const gaps = data.words.map((w, i) => data.text.slice(i ? data.words[i - 1]!.end : 0, w.start));
  const tail = data.text.slice(data.words.at(-1)?.end ?? 0);
  const split = (gap: string) => {
    const after = /^\S*/.exec(gap)![0];
    const rest = gap.slice(after.length);
    const before = /\S*$/.exec(rest)![0];
    return { after, middle: rest.slice(0, rest.length - before.length), before };
  };
  data.words.forEach((w, i) => {
    const gap = split(gaps[i]!);
    const next = i + 1 < data.words.length ? split(gaps[i + 1]!).after : /^\S*/.exec(tail)![0];
    if (i === 0) parts.push(gap.middle);
    const surface = data.text.slice(w.start, w.end);
    parts.push(
      <span key={i} className="whitespace-nowrap">
        {i === 0 ? gap.after + gap.before : gap.before}
        {w.senseId === null ? (
          surface
        ) : (
          <button
            type="button"
            onClick={() => setOpen(open === i ? null : i)}
            aria-expanded={open === i}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded px-0.5 align-middle ${focusRing} ${
              open === i
                ? "bg-brand-100 dark:bg-brand-900"
                : w.known
                  ? "hover:bg-ink-100 dark:hover:bg-ink-800"
                  : "underline decoration-dotted decoration-2 underline-offset-4"
            }`}
          >
            {surface}
          </button>
        )}
        {next}
      </span>,
    );
    if (i + 1 < data.words.length) parts.push(split(gaps[i + 1]!).middle);
  });
  parts.push(tail.slice(/^\S*/.exec(tail)![0].length));

  const answered = choice !== null;
  const canFinish = !data.question || answered;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-10">
      <Link href="/read" className={`${link} -mb-3 self-start text-sm`}>
        ← Reading
      </Link>
      <h1 className="text-3xl font-extrabold tracking-tight">
        {data.kind === "passage" ? "Passage" : "Sentence"}
      </h1>

      <section className="card flex flex-col gap-3 p-5">
        <p lang="es" className="text-2xl leading-loose">
          {parts}
        </p>
        <p className={`text-sm ${muted}`}>
          Tap a word for its meaning. Dotted words are new to you.
        </p>
        {shown && shown.senseId !== null && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>
              <span lang="es" className="font-semibold">
                {shown.headword}
              </span>{" "}
              {shown.gloss}
            </span>
            {!shown.known &&
              (studying.has(shown.senseId) ? (
                <span className={`text-sm ${muted}`}>In your study list</span>
              ) : (
                <Button variant="secondary" disabled={busy} onClick={() => study(shown)}>
                  Add to study
                </Button>
              ))}
          </div>
        )}
      </section>

      <details className="card px-5 py-3">
        <summary className={`cursor-pointer font-semibold ${focusRing}`}>
          Show the translation
        </summary>
        <p className="mt-2">{data.translation}</p>
      </details>

      {data.question && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-xl font-bold">{data.question.prompt}</legend>
          {data.question.options.map((o, i) => {
            const right = i === data.question!.answer;
            const look = !answered
              ? "btn-secondary"
              : right
                ? "border-2 border-green-600 bg-green-50 text-ink-900 disabled:opacity-100 dark:bg-green-950 dark:text-ink-50"
                : i === choice
                  ? "border-2 border-red-600 bg-red-50 text-ink-900 disabled:opacity-100 dark:bg-red-950 dark:text-ink-50"
                  : "btn-secondary";
            return (
              <button
                key={i}
                type="button"
                disabled={answered}
                onClick={() => setChoice(i)}
                className={`btn justify-start text-left ${look} ${focusRing}`}
              >
                {answered && right && <span aria-hidden="true">✓ </span>}
                {answered && !right && i === choice && <span aria-hidden="true">✗ </span>}
                {o}
                {answered && right && <span className="sr-only"> (right answer)</span>}
              </button>
            );
          })}
          {answered && (
            <p role="status" className="font-semibold">
              {choice === data.question.answer
                ? "Right."
                : `Not quite: ${data.question.options[data.question.answer]}`}
            </p>
          )}
        </fieldset>
      )}

      {newWords.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xl font-bold">New words here</h2>
          <ul className="card divide-y-2 divide-ink-100 dark:divide-ink-800">
            {newWords.map((w) => (
              <li
                key={w.senseId}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
              >
                <span>
                  <span lang="es" className="font-semibold">
                    {w.headword}
                  </span>{" "}
                  {w.gloss}
                </span>
                {studying.has(w.senseId!) ? (
                  <span className={`text-sm ${muted}`}>In your study list</span>
                ) : (
                  <Button variant="secondary" disabled={busy} onClick={() => study(w)}>
                    Add to study
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className={`text-sm ${muted}`}>
            Words you add are taught in your next training sessions.
          </p>
        </section>
      )}

      <ErrorText>{error}</ErrorText>
      {done ? (
        <p role="status">
          Read.{" "}
          <Link href="/read" className={link}>
            Back to reading
          </Link>
        </p>
      ) : (
        <Button onClick={finish} disabled={busy || !canFinish} className="self-start">
          Done
        </Button>
      )}
    </main>
  );
}

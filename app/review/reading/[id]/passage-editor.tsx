"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ErrorText, focusRing, link, muted, Page, postJson } from "@/app/_components/ui";
import type { ContentStatus, PassageKind, UntaughtKind } from "@/lib/content/constants";

// One reading passage in the review tool. The Spanish and its word links are shown, not
// edited: a wrong word means rejecting the passage (lib/review/passages.ts).

type Word = {
  start: number;
  end: number;
  untaught: UntaughtKind | null;
  senseId: number | null;
  headword: string | null;
  gloss: string | null;
  level: number | null;
  live: boolean;
};
type Question = { prompt: string; options: string[]; answer: number };

export type PassageData = {
  id: number;
  kind: PassageKind;
  level: number;
  status: ContentStatus;
  loadedAt: string;
  text: string;
  translation: string;
  question: Question | null;
  words: Word[];
  notes: { field: string; check: string; message: string }[];
  lastReject: string | null;
  nextId: number | null;
};

const UNTAUGHT_LABEL: Record<UntaughtKind, string> = {
  function: "function word (not taught)",
  name: "name",
  number: "number",
};

/** The Spanish with each word marked: new for the level, not live yet, or untaught. */
function TaggedText({ text, words, level }: { text: string; words: Word[]; level: number }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [i, w] of words.entries()) {
    if (w.start > at) parts.push(text.slice(at, w.start));
    const look = w.untaught
      ? "text-ink-500"
      : !w.live
        ? "bg-red-100 dark:bg-red-950"
        : (w.level ?? 0) > level
          ? "bg-amber-100 dark:bg-amber-950"
          : "";
    parts.push(
      <span key={i} className={`rounded ${look}`}>
        {text.slice(w.start, w.end)}
      </span>,
    );
    at = w.end;
  }
  parts.push(text.slice(at));
  return (
    <p lang="es" className="text-xl leading-relaxed">
      {parts}
    </p>
  );
}

export function PassageEditor({ data }: { data: PassageData }) {
  const router = useRouter();
  const [translation, setTranslation] = useState(data.translation);
  const [question, setQuestion] = useState<Question | null>(data.question);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const dirty =
    translation !== data.translation || JSON.stringify(question) !== JSON.stringify(data.question);
  const waiting = data.status === "draft" || data.status === "ai_checked";

  async function run(url: string, body: unknown, after: (d: unknown) => void) {
    setBusy(true);
    setError(null);
    setSaved(null);
    const r = await postJson(url, body);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    after(r.data);
  }
  const goNext = () => {
    if (data.nextId) router.push(`/review/reading/${data.nextId}`);
    else router.push("/review/reading");
  };
  const save = () =>
    run(
      `/api/review/passages/${data.id}`,
      { loadedAt: data.loadedAt, translation, ...(question ? { question } : {}) },
      (d) => {
        setSaved((d as { changed: boolean }).changed ? "Saved as a draft." : "Nothing changed.");
        router.refresh();
      },
    );
  const approve = () =>
    run(`/api/review/passages/${data.id}/decision`, { action: "approve" }, goNext);
  const reject = () =>
    run(`/api/review/passages/${data.id}/decision`, { action: "reject", reason }, goNext);

  const above = data.words.filter((w) => !w.untaught && (w.level ?? 0) > data.level).length;
  const notLive = data.words.filter((w) => !w.untaught && !w.live).length;

  return (
    <Page
      title={`Level ${data.level} ${data.kind}`}
      back={{ href: "/review/reading", label: "Reading practice" }}
    >
      <p className={muted}>Status: {data.status.replace("_", " ")}</p>
      {data.lastReject && <p className={muted}>Rejected before: {data.lastReject}</p>}
      {data.notes.length > 0 && (
        <section className="card flex flex-col gap-1 p-4">
          <h2 className="font-bold">What the checks found</h2>
          <ul className="list-disc pl-5 text-sm">
            {data.notes.map((n, i) => (
              <li key={i}>
                {n.field}: {n.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-3 p-4">
        <TaggedText text={data.text} words={data.words} level={data.level} />
        <p className={`text-sm ${muted}`}>
          Grey: not taught (function words, names, numbers). Amber: above level {data.level} (
          {above}, at most 2). Red: not live yet ({notLive}); the passage waits for it.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-bold">Each word&apos;s meaning</h2>
        <ul className="card divide-y-2 divide-ink-100 dark:divide-ink-800">
          {data.words.map((w, i) => (
            <li key={i} className="flex flex-wrap gap-x-3 px-4 py-2">
              <span lang="es" className="min-w-24 font-semibold">
                {data.text.slice(w.start, w.end)}
              </span>
              {w.untaught ? (
                <span className={muted}>{UNTAUGHT_LABEL[w.untaught]}</span>
              ) : (
                <span>
                  <Link href={`/review/${w.senseId}`} className={link}>
                    <span lang="es">{w.headword}</span>
                  </Link>{" "}
                  {w.gloss} <span className={`text-sm ${muted}`}>level {w.level}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <label className="flex flex-col gap-1">
        <span className="font-semibold">English translation</span>
        <textarea
          value={translation}
          rows={3}
          onChange={(e) => setTranslation(e.target.value)}
          className={`field ${focusRing}`}
        />
      </label>

      {question && (
        <fieldset className="card flex flex-col gap-2 p-4">
          <legend className="font-semibold">Comprehension question (English)</legend>
          <input
            aria-label="Question"
            value={question.prompt}
            onChange={(e) => setQuestion({ ...question, prompt: e.target.value })}
            className={`field ${focusRing}`}
          />
          {question.options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              {/* The label is the 44px tap target around the small radio. */}
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <input
                  type="radio"
                  name="answer"
                  className="size-5"
                  aria-label={`Option ${i + 1} is the right answer`}
                  checked={question.answer === i}
                  onChange={() => setQuestion({ ...question, answer: i })}
                />
              </label>
              <input
                aria-label={`Option ${i + 1}`}
                value={o}
                onChange={(e) =>
                  setQuestion({
                    ...question,
                    options: question.options.map((x, j) => (j === i ? e.target.value : x)),
                  })
                }
                className={`field flex-1 ${focusRing}`}
              />
            </div>
          ))}
          <p className={`text-sm ${muted}`}>The selected option is the right answer.</p>
        </fieldset>
      )}

      <ErrorText>{error}</ErrorText>
      {saved && <p role="status">{saved}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy || !dirty}>
          Save
        </Button>
        {(waiting || dirty) && (
          <Button variant="secondary" onClick={approve} disabled={busy || dirty}>
            Approve
          </Button>
        )}
        {dirty && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setTranslation(data.translation);
              setQuestion(data.question);
            }}
          >
            Undo changes
          </Button>
        )}
      </div>
      {dirty && <p className={`text-sm ${muted}`}>Save your changes before approving.</p>}
      {data.status !== "live" && (
        <details>
          <summary className={`cursor-pointer font-semibold ${focusRing}`}>Reject</summary>
          <div className="mt-2 flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Why (kept with the passage)</span>
              <textarea
                value={reason}
                rows={2}
                onChange={(e) => setReason(e.target.value)}
                className={`field ${focusRing}`}
              />
            </label>
            <Button
              variant="danger"
              className="self-start"
              onClick={reject}
              disabled={busy || reason.trim().length < 3}
            >
              Reject this passage
            </Button>
            <p className={`text-sm ${muted}`}>
              A rejected passage is dropped; the next pipeline run writes a new one.
            </p>
          </div>
        </details>
      )}
    </Page>
  );
}

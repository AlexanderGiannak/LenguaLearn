"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ErrorText, link, muted, postJson } from "@/app/_components/ui";

type Result = {
  approved: { senses: number; passages: number };
  published: { senses: number; passages: number };
};

/**
 * Admin only: the pilot rule (owner, 2026-12-08). Publishes everything that passed the
 * automatic checks and the AI review, after the spot check. Never disabled for lack of
 * waiting senses: recordings, pictures and reading texts arrive after their senses are live.
 */
export function PilotPublishButton({ passed }: { passed: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function publish() {
    if (
      !confirm(
        `Publish the ${passed} senses that passed the AI checks, and any new recordings, pictures and reading texts that passed theirs, to students without a person reviewing each one?`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    const r = await postJson<Result>("/api/review/publish-checked", {});
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setDone(
      `Published ${r.data.published.senses} senses and ${r.data.published.passages} reading texts. Flagged senses, reported ones and pseudowords still need a person.`,
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2 card p-4">
      <p className="font-semibold">Pilot rule</p>
      <p className={`text-sm ${muted}`}>
        Read the{" "}
        <Link href="/review/spot-check" className={link}>
          spot check
        </Link>{" "}
        first. Then this publishes everything that passed the checks; anything flagged waits for a
        person.
      </p>
      <Button onClick={publish} disabled={busy} className="self-start">
        Publish what passed the checks
      </Button>
      {done && <p role="status">{done}</p>}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { HttpError } from "@/lib/http/handler";
import { learnerPage } from "@/lib/train/page-gate";
import { readingText } from "@/lib/train/reading";
import { Reader } from "./reader";

export const metadata: Metadata = { title: "Reading · LenguaLearn" };

export default function ReadTextPage({ params }: PageProps<"/read/[id]">) {
  return (
    <Suspense>
      <ReadText params={params} />
    </Suspense>
  );
}

async function ReadText({ params }: Pick<PageProps<"/read/[id]">, "params">) {
  const { id: raw } = await params;
  const u = await learnerPage(`/read/${raw}`);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) notFound();
  const text = await readingText(u.id, id).catch((e: unknown) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  return <Reader data={text} />;
}

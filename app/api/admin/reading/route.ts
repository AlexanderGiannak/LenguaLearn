import { z } from "zod";
import { denyAdminRequest, json, zodIssues } from "@/lib/admin/route";
import { readingInputs } from "@/lib/content/reading-pipeline";
import { getDb } from "@/lib/db/client";

// The reading script (npm run content:reading) asks here which live senses a level's texts
// may use and which texts the level already has. Content only: nothing about learners.

const querySchema = z.strictObject({
  // No level ceiling (spec: Levels); the bound is only the database's integer range.
  level: z.coerce.number().int().min(1).max(2_147_483_646),
});

export async function GET(request: Request) {
  const denied = denyAdminRequest(request);
  if (denied) return denied;
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    return json({ error: "invalid query", issues: zodIssues(parsed.error.issues) }, 400);
  }
  return json(await readingInputs(getDb(), parsed.data.level));
}

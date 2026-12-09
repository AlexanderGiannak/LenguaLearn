import { getDb } from "@/lib/db/client";
import { handle } from "@/lib/http/handler";
import { reviewerFor } from "@/lib/review/access";
import { publishPassedChecks } from "@/lib/review/pilot";

// The pilot rule (owner, 2026-12-08): the admin publishes everything that passed the
// automatic checks and the AI review, without a person reviewing each sense.
export async function POST(request: Request) {
  return handle(request, { roles: ["admin"] }, async ({ user }) =>
    publishPassedChecks(getDb(), await reviewerFor(user)),
  );
}

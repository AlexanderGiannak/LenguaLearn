import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { handle, parse } from "@/lib/http/handler";
import { reviewerFor } from "@/lib/review/access";
import { editPassage } from "@/lib/review/passages";
import { passageEditSchema } from "@/lib/review/schema";

// Saves a reviewer's fix to a reading passage's translation or question.
export async function POST(request: Request, ctx: RouteContext<"/api/review/passages/[id]">) {
  return handle(request, { roles: ["teacher", "admin"] }, async ({ user, body }) => {
    const reviewer = await reviewerFor(user);
    const id = parse(z.coerce.number().int().positive().max(2_147_483_647), (await ctx.params).id);
    return editPassage(getDb(), reviewer, id, parse(passageEditSchema, body));
  });
}

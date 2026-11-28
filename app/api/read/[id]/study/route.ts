import { z } from "zod";
import { handle, parse } from "@/lib/http/handler";
import { addToStudy } from "@/lib/train/reading";
import { TRAINING_ROLES } from "@/lib/train/roles";

const id = z.coerce.number().int().positive().max(2_147_483_647);

// Adds a word from the text being read to the learner's study list.
export async function POST(request: Request, ctx: RouteContext<"/api/read/[id]/study">) {
  return handle(request, { roles: TRAINING_ROLES }, async ({ user, body }) => {
    const { senseId } = parse(z.strictObject({ senseId: id }), body);
    return addToStudy(user.id, parse(id, (await ctx.params).id), senseId);
  });
}

import { z } from "zod";
import { handle, parse } from "@/lib/http/handler";
import { markRead } from "@/lib/train/reading";
import { TRAINING_ROLES } from "@/lib/train/roles";

const id = z.coerce.number().int().positive().max(2_147_483_647);

// Marks a reading text finished. The body is empty: the comprehension answer is not sent.
export async function POST(request: Request, ctx: RouteContext<"/api/read/[id]">) {
  return handle(request, { roles: TRAINING_ROLES }, async ({ user, body }) => {
    parse(z.strictObject({}), body);
    return markRead(user.id, parse(id, (await ctx.params).id));
  });
}

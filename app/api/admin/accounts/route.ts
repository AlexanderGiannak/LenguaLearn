import { z } from "zod";
import { adminDeleteClass, adminDeleteStudent, logAdminAction } from "@/lib/account/data";
import { denyAdminRequest, json, readJsonBody, zodIssues } from "@/lib/admin/route";
import { fixturesAllowed } from "@/lib/admin/auth";
import { setAdminAccount } from "@/lib/auth/accounts";
import { purgeAllDemoAccounts } from "@/lib/demo/service";
import { setReviewer } from "@/lib/review/access";
import { seedDemoClass, seedDemoLearner } from "@/lib/teacher/demo";
import { purgeScheduledDeletions } from "@/lib/teacher/scope";

// District deletion requests and the scheduled purge (spec: Deletion and export), content
// reviewer grants, and the admin account. Admin token only; every action is written to admin_action_log.

const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("delete_student"), id: z.string().min(1).max(64) }),
  z.strictObject({
    action: z.literal("delete_class"),
    id: z.uuid(),
    withStudents: z.boolean().default(true),
  }),
  z.strictObject({ action: z.literal("purge_scheduled") }),
  // Content reviewers (Phase 9 step 4): a verified teacher account, by its email.
  z.strictObject({
    action: z.literal("set_reviewer"),
    email: z.email().max(254),
    canReview: z.boolean(),
  }),
  // The admin account (the review tool's spot check and publish), or a new password for
  // it. Sign-ups are closed in production, so this is the only way to make one.
  z.strictObject({
    action: z.literal("set_admin"),
    email: z.email().max(254),
    password: z.string().min(8).max(128),
  }),
  // Every demo account (demo_account), with its classes and students: for switching a
  // site's demo mode off.
  z.strictObject({ action: z.literal("purge_demo_accounts") }),
  // Demo class for local development and PR previews only (never production).
  z.strictObject({
    action: z.literal("seed_demo_class"),
    students: z.int().min(1).max(40).default(25),
    days: z.int().min(1).max(28).default(7),
  }),
  // A learner with a few weeks of practice, same environments as the demo class.
  z.strictObject({
    action: z.literal("seed_demo_learner"),
    days: z.int().min(1).max(28).default(21),
  }),
]);

export async function POST(request: Request) {
  const denied = denyAdminRequest(request);
  if (denied) return denied;
  const body = await readJsonBody(request, 10_000);
  if (!body.ok) return body.response;
  const parsed = schema.safeParse(body.value);
  if (!parsed.success)
    return json({ error: "invalid payload", issues: zodIssues(parsed.error.issues) }, 400);
  const a = parsed.data;
  if (a.action === "delete_student") await adminDeleteStudent(a.id);
  if (a.action === "delete_class") await adminDeleteClass(a.id, a.withStudents);
  if (a.action === "purge_scheduled") return json({ purged: await purgeScheduledDeletions() });
  if (a.action === "set_reviewer") {
    const result = await setReviewer(a.email, a.canReview);
    if ("error" in result) return json({ error: result.error }, 409);
    await logAdminAction(a.canReview ? "grant_reviewer" : "revoke_reviewer", result.id);
    return json({ ok: true });
  }
  if (a.action === "set_admin") {
    const result = await setAdminAccount(a);
    if ("error" in result) return json({ error: result.error }, 409);
    await logAdminAction(result.created ? "create_admin" : "reset_admin_password", result.id);
    return json({ ok: true, created: result.created });
  }
  if (a.action === "purge_demo_accounts") return json({ purged: await purgeAllDemoAccounts() });
  if (a.action === "seed_demo_class") {
    if (!fixturesAllowed(process.env)) {
      return json({ error: "demo classes are not allowed in this environment" }, 403);
    }
    const demo = await seedDemoClass({ students: a.students, days: a.days });
    return json({
      classId: demo.classId,
      teacherEmail: demo.teacherEmail,
      teacherPassword: demo.teacherPassword,
    });
  }
  if (a.action === "seed_demo_learner") {
    if (!fixturesAllowed(process.env)) {
      return json({ error: "demo learners are not allowed in this environment" }, 403);
    }
    const demo = await seedDemoLearner({ days: a.days });
    return json({ username: demo.username, password: demo.password });
  }
  return json({ ok: true });
}

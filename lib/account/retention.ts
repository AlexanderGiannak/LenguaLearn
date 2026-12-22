// The nightly clean-ups that keep the privacy policy's time limits (spec: What the app
// stores; Deletion and export). Railway's nightly cron runs them through
// scripts/stats-job.mts, and the admin API's purge_scheduled runs the same purge. Plain SQL
// and no imports, so that script runs under plain Node.
import type { Sql } from "postgres";

const DAY_MS = 86_400_000;

export const RETENTION = {
  /** Typed answers are kept this long; after that only how each was graded is kept. */
  typedTextDays: 90,
};

/**
 * Deletes class students whose 30-day grace period has passed (their accounts cascade to
 * their cards, answers and sessions). A student who joined another class since is kept,
 * and their deletion date cleared.
 */
export async function purgeScheduledStudents(sql: Sql, now = new Date()): Promise<number> {
  return sql.begin(async (tx) => {
    const due = await tx<{ id: string; seated: boolean }[]>`
      select u.id, exists (select 1 from seat s where s.student_id = u.id) as seated
      from "user" u
      where u.role = 'student' and u.scheduled_deletion_at <= ${now.toISOString()}::timestamptz
      for update`;
    const ids = due.filter((d) => !d.seated).map((d) => d.id);
    const keep = due.filter((d) => d.seated).map((d) => d.id);
    if (keep.length > 0) {
      await tx`update "user" set scheduled_deletion_at = null where id in ${tx(keep)}`;
    }
    if (ids.length > 0) {
      await tx`delete from "user" where id in ${tx(ids)}`;
      await tx`insert into admin_action_log (action, target)
        values ('purge_scheduled_students', ${`${ids.length} accounts`})`;
    }
    return ids.length;
  });
}

/** Clears typed answers older than the limit (the one update the answer log allows). */
export async function clearOldTypedAnswers(sql: Sql, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION.typedTextDays * DAY_MS);
  const rows = await sql`
    update answer_event set typed_text = null
    where typed_text is not null and server_received_at < ${cutoff.toISOString()}::timestamptz`;
  return rows.count;
}

export async function runRetention(sql: Sql, now = new Date()) {
  return {
    studentsDeleted: await purgeScheduledStudents(sql, now),
    typedAnswersCleared: await clearOldTypedAnswers(sql, now),
  };
}

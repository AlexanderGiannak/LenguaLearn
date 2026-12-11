# Incident plan

What to do if student data is ever exposed, or might have been. One page. Draft of 2026-12-10.
**Not legal advice. Check the deadlines against each district's signed agreement, which wins
where it is stricter.**

Owner: the project owner (privacy@lengualearn.com) handles every step.

## 1. Contain (first hour)

- Rotate whatever leaked or might have: `BETTER_AUTH_SECRET` (signs everyone out),
  `ADMIN_API_TOKEN_HASH` (`npm run admin:token`), the database password (Railway), and the
  AWS keys (`lengualearn-ses-sender`, `lengualearn-backup-writer`) in AWS and Railway.
- If the app itself is the problem, take it offline (Railway: remove the domain or scale the
  web service to zero) rather than leave it running.
- Save evidence before changing more: Railway logs, the deploy that was live, and what was
  accessed.

## 2. Assess (first 24 hours)

Write down: what data, whose (which classes, how many students, any teachers), from when to
when, how it happened, and whether it is still possible. Remember what the app holds: handles,
password hashes, answers and practice times; teacher names and emails. No student names.

## 3. Notify

| Who | When | How |
|---|---|---|
| Each affected district or school (its privacy contact) | Within 72 hours of confirming the incident, or sooner if its agreement says so | Email and a phone call |
| Affected teachers and independent learners | Without unreasonable delay, and within 30 days | Email |
| Parents of class students | Through the school, which knows who the students are; we never contact students | The school decides |
| State authorities, where the law requires it (for example Florida's Attorney General when 500 or more Florida residents are affected) | As the law requires | Per the statute |

**Review:** confirm the deadlines under Tenn. Code 47-18-2107, Fla. Stat. 501.171, FERPA and
the TN-NDPA.

Each notice says: what happened, what data, when, what we have done, what they should do (for
example, change a password), and how to reach us.

## 4. Fix and record

Fix the cause, add a test that would have caught it, and write a short report in
`docs/DECISIONS.md` (what happened, impact, fix, notices sent, dates). Review this plan
afterwards.

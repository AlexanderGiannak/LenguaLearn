import { defineRailway, github, postgres, preserve, project, service } from "railway/iac";

// US East (Virginia). Everything that touches student data runs in this one region.
const REGION = "us-east4-eqdc4a";

export default defineRailway((ctx) => {
  // Two environments from this one file: production (lengualearn.com, the real site) and
  // demo (try.lengualearn.com: sample words and one-click accounts, its own database).
  const demo = ctx.isEnvironment("demo");
  const site = demo ? "try.lengualearn.com" : "lengualearn.com";

  // The app reaches Postgres only over Railway's private network. The public TCP
  // proxy Railway adds to new databases is removed (see docs/DECISIONS.md).
  // No explicit region: its volume lives in "iad" (US East, Virginia), the same place as
  // the app, and naming the region here makes Railway plan a destructive "move".
  const db = postgres("postgres");

  const web = service("web", {
    // No "wait for CI" (checkSuites): it also waited on other GitHub apps' check suites that
    // never finish, so main never deployed. Branch protection already requires green CI
    // before anything reaches main.
    source: github("AlexanderGiannak/LenguaLearn", { branch: "main", checkSuites: false }),
    build: "npm run build",
    // Runs inside the private network before the new version takes traffic.
    preDeploy: "npm run db:migrate",
    start: "npm run start",
    // A new version only takes traffic once this returns 200 (database reachable).
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // One server on purpose: in-memory rate limiting stays valid (spec, "One Railway server").
    replicas: { [REGION]: 1 },
    // www redirects to the bare domain (next.config.ts). demo.lengualearn.com stays attached
    // until Let's Encrypt's rate limit lets its certificate through (docs/DECISIONS.md).
    domains: demo ? [site, "demo.lengualearn.com"] : [site, "www.lengualearn.com"],
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // PR environments copy this but use their own generated domain (lib/auth/base-url.ts).
      BETTER_AUTH_URL: `https://${site}`,
      ...(demo ? { DEMO_SITE: "1" } : {}),
      // Set by hand with `railway variables`, never written in source (see .env.example).
      ADMIN_API_TOKEN_HASH: preserve(),
      BETTER_AUTH_SECRET: preserve(),
      // The media address (media.lengualearn.com) for pictures and recordings (set by hand; docs/DECISIONS.md).
      MEDIA_BASE_URL: preserve(),
      // Email through SES (production only; set by hand, docs/DECISIONS.md 2026-12-10).
      EMAIL_TRANSPORT: preserve(),
      EMAIL_FROM: preserve(),
      SES_REGION: preserve(),
      SES_ACCESS_KEY_ID: preserve(),
      SES_SECRET_ACCESS_KEY: preserve(),
      // Accounts open on the real site when "1" (lib/site/config.ts); the owner sets it by hand.
      SIGNUPS_OPEN: preserve(),
      // Google sign-in for teachers and learners, off while unset (lib/auth/auth.ts).
      GOOGLE_CLIENT_ID: preserve(),
      GOOGLE_CLIENT_SECRET: preserve(),
    },
  });

  // The nightly job (spec: Hosting, "Railway cron service"): the retention clean-ups
  // (lib/account/retention.ts), then flags for senses with unusual answer statistics.
  // Runs at 08:00 UTC (3 or 4 a.m. in US Eastern), then exits. No Next build: the job is plain Node (scripts/stats-job.mts).
  const stats = service("stats", {
    source: github("AlexanderGiannak/LenguaLearn", { branch: "main", checkSuites: false }),
    build: "node --version",
    start: "npm run review:stats",
    deploy: { cronSchedule: "0 8 * * *", restartPolicyType: "NEVER" },
    replicas: { [REGION]: 1 },
    env: { DATABASE_URL: db.env.DATABASE_URL },
  });

  // The nightly backup (spec: Hosting; scripts/backup.mts): pg_dump to the S3 backup bucket,
  // then a restore check in a scratch database. Production only: the demo's data is made
  // up. Its own image (Node plus the Postgres 18 client), rebuilt only when its files change.
  const backup = service("backup", {
    source: github("AlexanderGiannak/LenguaLearn", { branch: "main", checkSuites: false }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "scripts/backup/Dockerfile",
      watchPatterns: ["scripts/backup.mts", "scripts/backup/**", "lib/aws/sigv4.ts"],
    },
    // 07:00 UTC (1 or 2 a.m. in US Central), an hour before the stats job.
    deploy: { cronSchedule: "0 7 * * *", restartPolicyType: "NEVER" },
    replicas: { [REGION]: 1 },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      BACKUP_BUCKET: "lengualearn-backups-680673770014-us-east-2-an",
      BACKUP_REGION: "us-east-2",
      // The IAM user lengualearn-backup-writer: may only add files (docs/DECISIONS.md).
      BACKUP_ACCESS_KEY_ID: preserve(),
      BACKUP_SECRET_ACCESS_KEY: preserve(),
    },
  });

  return project("lengualearn", {
    resources: demo ? [db, web, stats] : [db, web, stats, backup],
  });
});

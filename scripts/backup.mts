// The nightly backup (spec: Hosting, "nightly pg_dump to S3"; Phase 10). Railway's
// "backup" cron service runs this in its own container (scripts/backup/Dockerfile, with
// the Postgres 18 client tools) inside the private network:
//
//   1. pg_dump the database (custom format, compressed).
//   2. Upload it to the backup bucket under <environment>/<timestamp>.dump. The key may
//      only add files there: it cannot read, list or delete backups. The bucket encrypts
//      every file and deletes it after 28 days (docs/DECISIONS.md, 2026-12-10).
//   3. Prove the dump restores: load it into a scratch database on the same server,
//      compare row counts with the live tables, and drop the scratch database. Nothing
//      leaves Railway and AWS.
//
// Any failure exits non-zero, so Railway shows the run as failed.
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { signRequest } from "../lib/aws/sigv4.ts";

const exec = promisify(execFile);
const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const databaseUrl = need("DATABASE_URL");
const bucket = need("BACKUP_BUCKET");
const region = need("BACKUP_REGION");
const credentials = {
  accessKeyId: need("BACKUP_ACCESS_KEY_ID"),
  secretAccessKey: need("BACKUP_SECRET_ACCESS_KEY"),
};
const environment = process.env.RAILWAY_ENVIRONMENT_NAME ?? "local";
const file = "/tmp/backup.dump";
const scratch = "restore_check";

// Tables whose counts the restore is checked against: accounts, classes and the answer
// history (the data that matters most), plus the content.
const TABLES = ["user", "classroom", "seat", "card", "answer_event", "lemma", "sense"];

// The connection goes to the Postgres tools as PG* environment variables, never as
// arguments: a failed command's error message repeats its arguments, and the password
// would end up in the log.
const db = new URL(databaseUrl);
const pgEnv = {
  ...process.env,
  PGHOST: db.hostname,
  PGPORT: db.port || "5432",
  PGUSER: decodeURIComponent(db.username),
  PGPASSWORD: decodeURIComponent(db.password),
};
const liveDb = decodeURIComponent(db.pathname.slice(1));

async function run(tool: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await exec(tool, args, { env: pgEnv, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    const stderr = (e as { stderr?: string }).stderr ?? "";
    throw new Error(`${tool} failed: ${stderr.trim().slice(0, 2000)}`);
  }
}

/** Runs SQL with psql and returns its unaligned output. */
async function psql(database: string, query: string): Promise<string> {
  return (await run("psql", ["-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", query])).trim();
}

async function counts(database: string): Promise<Record<string, number>> {
  const query = TABLES.map((t) => `select '${t}', count(*) from "${t}"`).join(" union all ");
  const out = await psql(database, query);
  return Object.fromEntries(
    out.split("\n").map((line) => {
      const [table, n] = line.split("|");
      return [table!, Number(n)];
    }),
  );
}

async function upload(key: string, body: Buffer): Promise<void> {
  const url = `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  const headers = signRequest({
    method: "PUT",
    url,
    body,
    region,
    service: "s3",
    s3: true,
    credentials,
    headers: {
      "content-type": "application/octet-stream",
      "x-amz-server-side-encryption": "AES256",
    },
  });
  // S3 checks the body against the signed x-amz-content-sha256, so a stored file is
  // exactly the dump that was made.
  const res = await fetch(url, { method: "PUT", headers, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`upload refused: ${res.status} ${await res.text()}`);
}

const started = Date.now();
const before = await counts(liveDb);
await run("pg_dump", [
  "--format=custom",
  "--no-owner",
  "--no-privileges",
  `--file=${file}`,
  `--dbname=${liveDb}`,
]);
const after = await counts(liveDb);
const dump = await readFile(file);
const key = `${environment}/${new Date().toISOString().replace(/[:.]/g, "-")}.dump`;
await upload(key, dump);
console.log(`Uploaded ${key} (${(dump.length / 1_048_576).toFixed(1)} MB).`);

try {
  await psql(liveDb, `drop database if exists ${scratch}`);
  await psql(liveDb, `create database ${scratch}`);
  await run("pg_restore", [
    "--no-owner",
    "--no-privileges",
    "--exit-on-error",
    `--dbname=${scratch}`,
    file,
  ]);
  const restored = await counts(scratch);
  // The dump is one snapshot taken between the two live counts.
  const wrong = TABLES.filter((t) => {
    const lo = Math.min(before[t]!, after[t]!);
    const hi = Math.max(before[t]!, after[t]!);
    return !(restored[t]! >= lo && restored[t]! <= hi);
  });
  if (wrong.length > 0) {
    throw new Error(
      `restore check failed for ${wrong.map((t) => `${t} (live ${before[t]}–${after[t]}, restored ${restored[t]})`).join(", ")}`,
    );
  }
  console.log(
    `Restore check passed: ${TABLES.map((t) => `${t} ${restored[t]}`).join(", ")}. ` +
      `${Math.round((Date.now() - started) / 1000)} s in all.`,
  );
} finally {
  await psql(liveDb, `drop database if exists ${scratch}`).catch((e) =>
    console.error("could not drop the scratch database", e),
  );
  await rm(file, { force: true });
}

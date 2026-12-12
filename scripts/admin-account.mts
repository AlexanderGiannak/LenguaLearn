// Creates the admin account on a site (the review tool's spot check and publish), or sets a
// new password on it. Goes through the admin API, so it works while sign-ups are closed.
// The password is typed at a hidden prompt, never on the command line (shell history).
//
//   npm run admin:account -- --email you@example.com                          # local app
//   npm run admin:account -- https://lengualearn.com --email you@example.com --yes
//
// Needs ADMIN_API_TOKEN (from .env.local, or the environment) for the target site.
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const email = flag("--email");
const baseUrl = (
  args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--email") ?? "http://localhost:3000"
).replace(/\/$/, "");
const token = process.env.ADMIN_API_TOKEN;

if (!email) {
  console.error("Give the admin's email: npm run admin:account -- [<url>] --email you@example.com");
  process.exit(1);
}
if (!token) {
  console.error("ADMIN_API_TOKEN is not set. Run `npm run admin:token` to make one.");
  process.exit(1);
}
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl);
if (!local && !args.includes("--yes")) {
  console.error(`This sets the admin account on ${baseUrl}. Add --yes to go ahead.`);
  process.exit(1);
}

if (!process.stdin.isTTY) {
  console.error(
    "This asks for the password, so run it in a terminal window (not through a `!` command or a pipe).",
  );
  process.exit(1);
}

/** Reads a line without echoing it. */
function hidden(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const output = rl as unknown as { _writeToOutput: (s: string) => void };
  let prompted = false;
  output._writeToOutput = (s) => {
    if (!prompted) process.stdout.write(s);
    prompted = true;
  };
  return new Promise((resolve) =>
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    }),
  );
}

const password = await hidden("Password (8 to 128 characters): ");
if (password.length < 8 || password.length > 128) {
  console.error("The password must be 8 to 128 characters.");
  process.exit(1);
}
if ((await hidden("Again: ")) !== password) {
  console.error("The passwords don't match.");
  process.exit(1);
}

const res = await fetch(`${baseUrl}/api/admin/accounts`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ action: "set_admin", email, password }),
});
const body = (await res.json().catch(() => ({}))) as { created?: boolean; error?: string };
if (!res.ok) {
  console.error(`${baseUrl} refused: ${res.status} ${body.error ?? ""}`);
  process.exit(1);
}
console.log(
  body.created
    ? `Admin account created on ${baseUrl}. Sign in at ${baseUrl}/sign-in with ${email}.`
    : `New password set for the admin ${email} on ${baseUrl}; its other sessions are signed out.`,
);

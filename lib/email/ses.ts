import { signRequest } from "@/lib/aws/sigv4";
import type { Email } from "./mailer";

// Sends one plain-text email through Amazon SES (API v2). The credentials belong to an IAM
// user that may only send from the lengualearn.com identity (docs/DECISIONS.md, 2026-12-10).

export type SesConfig = {
  region: string;
  from: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export function sesConfig(env: Record<string, string | undefined>): SesConfig | null {
  const { SES_REGION, EMAIL_FROM, SES_ACCESS_KEY_ID, SES_SECRET_ACCESS_KEY } = env;
  if (!SES_REGION || !EMAIL_FROM || !SES_ACCESS_KEY_ID || !SES_SECRET_ACCESS_KEY) return null;
  return {
    region: SES_REGION,
    from: EMAIL_FROM,
    accessKeyId: SES_ACCESS_KEY_ID,
    secretAccessKey: SES_SECRET_ACCESS_KEY,
  };
}

export async function sendWithSes(
  email: Email,
  config: SesConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = `https://email.${config.region}.amazonaws.com/v2/email/outbound-emails`;
  const body = JSON.stringify({
    FromEmailAddress: config.from,
    Destination: { ToAddresses: [email.to] },
    Content: {
      Simple: {
        Subject: { Data: email.subject, Charset: "UTF-8" },
        Body: { Text: { Data: email.text, Charset: "UTF-8" } },
      },
    },
  });
  const headers = signRequest({
    method: "POST",
    url,
    body,
    region: config.region,
    service: "ses",
    headers: { "content-type": "application/json" },
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const res = await fetchImpl(url, { method: "POST", headers, body });
  if (!res.ok) {
    // SES's message (sandbox, throttling, a suppressed address) with any email address
    // blanked: in the sandbox SES names the unverified recipient, and addresses stay out
    // of the logs.
    const detail = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "";
    const redacted = detail.replace(/[^\s<>"',;:]+@[^\s<>"',;:]+/g, "[address]");
    throw new Error(`SES refused the email: ${res.status} ${redacted}`.trim());
  }
}

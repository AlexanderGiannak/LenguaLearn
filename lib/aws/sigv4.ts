import { createHash, createHmac } from "node:crypto";

// AWS Signature Version 4 for the app's few AWS calls (SES SendEmail, the backup upload to
// S3), written against the platform's crypto instead of pulling in the AWS SDK. Covers
// requests to a path with no query string. Imports nothing else, so the backup job can run
// it under plain Node (scripts/backup.mts).

export type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
};

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string) =>
  createHmac("sha256", key).update(data, "utf8").digest();

/** `20261210T120000Z`: the timestamp format SigV4 signs. */
export function amzDate(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/**
 * Headers (including Authorization) for a signed request. Every header passed in is
 * signed. S3 also wants `x-amz-content-sha256`: pass `s3: true`.
 */
export function signRequest(input: {
  method: "POST" | "PUT";
  url: string;
  body: string | Uint8Array;
  region: string;
  service: string;
  credentials: AwsCredentials;
  headers: Record<string, string>;
  s3?: boolean;
  now?: Date;
}): Record<string, string> {
  const url = new URL(input.url);
  const date = amzDate(input.now ?? new Date());
  const day = date.slice(0, 8);
  const payloadHash = sha256(input.body);
  const headers: Record<string, string> = { host: url.host, "x-amz-date": date };
  for (const [name, value] of Object.entries(input.headers)) headers[name.toLowerCase()] = value;
  if (input.s3) headers["x-amz-content-sha256"] = payloadHash;
  if (input.credentials.sessionToken) {
    headers["x-amz-security-token"] = input.credentials.sessionToken;
  }
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(";");
  const canonical = [
    input.method,
    url.pathname
      .split("/")
      .map((s) => encodeURIComponent(decodeURIComponent(s)))
      .join("/"),
    "",
    names.map((n) => `${n}:${headers[n]!.trim()}\n`).join(""),
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  let key = hmac(`AWS4${input.credentials.secretAccessKey}`, day);
  for (const part of [input.region, input.service, "aws4_request"]) key = hmac(key, part);
  const signature = createHmac("sha256", key).update(toSign, "utf8").digest("hex");
  return {
    ...headers,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

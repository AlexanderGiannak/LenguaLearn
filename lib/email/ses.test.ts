import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "./mailer";
import { sendWithSes, sesConfig } from "./ses";
import { amzDate, signPost } from "./sigv4";

const config = {
  region: "us-east-2",
  from: "LenguaLearn <no-reply@lengualearn.com>",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

describe("signPost", () => {
  // Frozen after the signer was checked against AWS itself (an STS call signed with it
  // returned 200), so a change to the signing steps shows up here.
  it("signs the same request the same way", () => {
    const headers = signPost({
      url: "https://email.us-east-2.amazonaws.com/v2/email/outbound-emails",
      body: '{"a":1}',
      region: "us-east-2",
      service: "ses",
      contentType: "application/json",
      credentials: config,
      now: new Date("2026-12-10T12:00:00Z"),
    });
    expect(headers["x-amz-date"]).toBe("20261210T120000Z");
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261210/us-east-2/ses/aws4_request, " +
        "SignedHeaders=content-type;host;x-amz-date, " +
        "Signature=4a35df4262a572064723659c33e565660a4bc8363f1e89deb4f922cddb02336b",
    );
  });

  it("signs a session token when there is one", () => {
    const headers = signPost({
      url: "https://sts.us-east-2.amazonaws.com/",
      body: "",
      region: "us-east-2",
      service: "sts",
      contentType: "application/x-www-form-urlencoded",
      credentials: { ...config, sessionToken: "token" },
    });
    expect(headers["x-amz-security-token"]).toBe("token");
    expect(headers.authorization).toContain(
      "SignedHeaders=content-type;host;x-amz-date;x-amz-security-token",
    );
  });

  it("formats the timestamp without separators or milliseconds", () => {
    expect(amzDate(new Date("2026-01-02T03:04:05.678Z"))).toBe("20260102T030405Z");
  });
});

describe("SES", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("needs every setting", () => {
    expect(sesConfig({ SES_REGION: "us-east-2", EMAIL_FROM: "a@b.co" })).toBeNull();
  });

  it("posts a plain-text message to SES v2", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendWithSes({ to: "t@example.com", subject: "Hi", text: "Body" }, config, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://email.us-east-2.amazonaws.com/v2/email/outbound-emails");
    expect(JSON.parse(init.body as string)).toEqual({
      FromEmailAddress: config.from,
      Destination: { ToAddresses: ["t@example.com"] },
      Content: {
        Simple: {
          Subject: { Data: "Hi", Charset: "UTF-8" },
          Body: { Text: { Data: "Body", Charset: "UTF-8" } },
        },
      },
    });
    expect((init.headers as Record<string, string>).authorization).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  it("reports a refusal without the recipient's address", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            message:
              "Email address is not verified. The following identities failed the check in region US-EAST-2: t@example.com",
          }),
          {
            status: 400,
          },
        ),
    );
    const sent = sendWithSes({ to: "t@example.com", subject: "Hi", text: "B" }, config, fetchImpl);
    await expect(sent).rejects.toThrow(
      "SES refused the email: 400 Email address is not verified. The following identities failed the check in region US-EAST-2: [address]",
    );
    await expect(sent).rejects.not.toThrow("t@example.com");
  });

  it("is used when EMAIL_TRANSPORT is ses, and refuses without its settings", async () => {
    vi.stubEnv("EMAIL_TRANSPORT", "ses");
    await expect(sendEmail({ to: "t@example.com", subject: "s", text: "t" })).rejects.toThrow(
      "not configured",
    );
  });
});

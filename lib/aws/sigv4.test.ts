import { describe, expect, it } from "vitest";
import { amzDate, signRequest } from "./sigv4";

describe("signRequest", () => {
  // The "PUT Object" example in AWS's Signature Version 4 documentation for S3.
  it("matches AWS's published S3 example", () => {
    const headers = signRequest({
      method: "PUT",
      url: "https://examplebucket.s3.amazonaws.com/test$file.text",
      body: "Welcome to Amazon S3.",
      region: "us-east-1",
      service: "s3",
      s3: true,
      now: new Date("2013-05-24T00:00:00Z"),
      headers: {
        date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
      credentials: {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      },
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, " +
        "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
    expect(headers["x-amz-content-sha256"]).toBe(
      "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
    );
  });

  it("signs a session token when there is one", () => {
    const headers = signRequest({
      method: "POST",
      url: "https://sts.us-east-2.amazonaws.com/",
      body: "",
      region: "us-east-2",
      service: "sts",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      credentials: { accessKeyId: "AKID", secretAccessKey: "secret", sessionToken: "token" },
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashAdminToken } from "@/lib/admin/auth";
import { GET as audioGet, POST as audioPost } from "./audio/route";
import { GET as imagesGet, POST as imagesPost } from "./images/route";
import { GET as readingGet } from "./reading/route";
import { POST as importPost } from "./import/route";
import { POST as statusPost } from "./status/route";

// These cases are all refused before the database is touched, so they run without one.
// The success paths are covered by the database tests and the end-to-end seed.

const TOKEN = "route-test-token-0123456789abcdef0123456789";

function post(url: string, body: string, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
}

const routes = [
  ["import", importPost, "http://localhost/api/admin/import"],
  ["status", statusPost, "http://localhost/api/admin/status"],
  ["audio", audioPost, "http://localhost/api/admin/audio"],
  ["images", imagesPost, "http://localhost/api/admin/images"],
] as const;

beforeEach(() => {
  vi.stubEnv("ADMIN_API_TOKEN_HASH", hashAdminToken(TOKEN));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(routes)("POST /api/admin/%s", (_name, handler, url) => {
  const auth = { authorization: `Bearer ${TOKEN}` };

  it("rejects a request without a token", async () => {
    const res = await handler(post(url, "{}"));
    expect(res.status).toBe(401);
  });

  it("rejects a wrong token", async () => {
    const res = await handler(post(url, "{}", { authorization: "Bearer wrong" }));
    expect(res.status).toBe(401);
  });

  it("rejects every token when no hash is configured", async () => {
    vi.stubEnv("ADMIN_API_TOKEN_HASH", "");
    const res = await handler(post(url, "{}", auth));
    expect(res.status).toBe(401);
  });

  it("rejects browser requests, even with the right token", async () => {
    const res = await handler(post(url, "{}", { ...auth, origin: "https://evil.example" }));
    expect(res.status).toBe(403);
  });

  it("rejects a body that is not JSON", async () => {
    const res = await handler(post(url, "not json", auth));
    expect(res.status).toBe(400);
  });

  it("rejects a body that is too large", async () => {
    const res = await handler(post(url, "x".repeat(6 * 1024 * 1024), auth));
    expect(res.status).toBe(413);
  });

  it("rejects an invalid payload with a list of issues", async () => {
    const res = await handler(post(url, JSON.stringify({ unexpected: true }), auth));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues: unknown[] };
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it("never caches responses", async () => {
    const res = await handler(post(url, "{}"));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("fixture content", () => {
  it("is refused in Railway production", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    const res = await importPost(
      post("http://localhost/api/admin/import", JSON.stringify({ fixture: true, lemmas: [] }), {
        authorization: `Bearer ${TOKEN}`,
      }),
    );
    expect(res.status).toBe(403);
  });
});

describe("status changes", () => {
  it("rejects an unknown table name", async () => {
    const res = await statusPost(
      post(
        "http://localhost/api/admin/status",
        JSON.stringify({ changes: [{ table: "answer_event", id: 1, to: "live" }] }),
        { authorization: `Bearer ${TOKEN}` },
      ),
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /api/admin/audio", () => {
  const get = (headers: Record<string, string>, query = "") =>
    audioGet(new Request(`http://localhost/api/admin/audio${query}`, { headers }));

  it("rejects a request without the token, and browser requests", async () => {
    expect((await get({})).status).toBe(401);
    expect(
      (await get({ authorization: `Bearer ${TOKEN}`, origin: "https://evil.example" })).status,
    ).toBe(403);
  });

  it("rejects an unknown query parameter", async () => {
    expect((await get({ authorization: `Bearer ${TOKEN}` }, "?status=live")).status).toBe(400);
  });
});

describe("GET /api/admin/reading", () => {
  const get = (headers: Record<string, string>, query = "") =>
    readingGet(new Request(`http://localhost/api/admin/reading${query}`, { headers }));

  it("rejects a request without the token, browser requests and a missing level", async () => {
    expect((await get({}, "?level=1")).status).toBe(401);
    expect(
      (await get({ authorization: `Bearer ${TOKEN}`, origin: "https://evil.example" }, "?level=1"))
        .status,
    ).toBe(403);
    expect((await get({ authorization: `Bearer ${TOKEN}` })).status).toBe(400);
    expect((await get({ authorization: `Bearer ${TOKEN}` }, "?level=0")).status).toBe(400);
  });
});

describe("GET /api/admin/images", () => {
  const get = (headers: Record<string, string>, query = "") =>
    imagesGet(new Request(`http://localhost/api/admin/images${query}`, { headers }));

  it("rejects a request without the token, browser requests and unknown parameters", async () => {
    expect((await get({})).status).toBe(401);
    expect(
      (await get({ authorization: `Bearer ${TOKEN}`, origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await get({ authorization: `Bearer ${TOKEN}` }, "?all=1")).status).toBe(400);
  });
});

describe("attaching images", () => {
  const item = {
    senseId: 1,
    imageDescription: "A red car.",
    fileKey: "images/abc123.jpg",
    alt: "A red car",
    source: "https://example.org/photo",
    license: "CC BY 4.0",
    attribution: "Photo by someone",
  };
  const attach = (fileKey: string) =>
    imagesPost(
      post("http://localhost/api/admin/images", JSON.stringify({ items: [{ ...item, fileKey }] }), {
        authorization: `Bearer ${TOKEN}`,
      }),
    );

  it("accepts only JPEG paths under images/", async () => {
    for (const bad of ["audio/abc.jpg", "images/../x.jpg", "images/abc.png", "images/ABC.jpg"]) {
      expect((await attach(bad)).status).toBe(400);
    }
  });
});

describe("attaching audio", () => {
  it("accepts only paths under audio/", async () => {
    const res = await audioPost(
      post(
        "http://localhost/api/admin/audio",
        JSON.stringify({
          items: [
            {
              owner: "lemma",
              id: 1,
              text: "x",
              fileKey: "images/x.mp3",
              voiceId: "v",
              generatedAt: new Date().toISOString(),
            },
          ],
        }),
        { authorization: `Bearer ${TOKEN}` },
      ),
    );
    expect(res.status).toBe(400);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { fakeDb, fakeStorage, csrf, testApp } from "./helpers.ts";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("health", () => {
  it("returns ok with a request id header", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", service: "eigen-api" });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps a safe incoming request id and replaces an unsafe one", async () => {
    ({ app } = await testApp());
    const kept = await app.inject({
      url: "/api/v1/health",
      headers: { "x-request-id": "trace-abc-12345" },
    });
    expect(kept.headers["x-request-id"]).toBe("trace-abc-12345");
    const replaced = await app.inject({
      url: "/api/v1/health",
      headers: { "x-request-id": "<script>alert(1)</script>" },
    });
    expect(replaced.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("ready", () => {
  it("is ready when database and storage respond", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/ready" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: "ready",
      checks: { database: { status: "ok" }, storage: { status: "ok" } },
    });
  });

  it("returns 503 and names the failing check", async () => {
    ({ app } = await testApp({ db: fakeDb(true), storage: fakeStorage(false) }));
    const res = await app.inject({ url: "/api/v1/ready" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: "not_ready",
      checks: { database: { status: "ok" }, storage: { status: "error" } },
    });
  });
});

describe("error format", () => {
  it("404 uses the standard shape, in English by default", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/nope" });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "We could not find what you were looking for.",
        requestId: res.headers["x-request-id"],
      },
    });
  });

  it("answers in the caller's language from Accept-Language", async () => {
    ({ app } = await testApp());
    const res = await app.inject({
      url: "/api/v1/nope",
      headers: { "accept-language": "hi-IN,en;q=0.5" },
    });
    expect(res.json().error).toMatchObject({
      code: "NOT_FOUND",
      message: "आप जो खोज रहे थे वह हमें नहीं मिला।",
    });
    expect(res.headers["content-language"]).toBe("hi");
  });

  it("falls back to English for languages without translations", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/nope", headers: { "accept-language": "ta" } });
    expect(res.json().error.message).toBe("We could not find what you were looking for.");
  });

  it("validation errors carry details", async () => {
    ({ app } = await testApp());
    app
      .withTypeProvider<ZodTypeProvider>()
      .post(
        "/api/v1/test-echo",
        { schema: { body: z.object({ name: z.string().min(2) }) } },
        async (req) => req.body,
      );
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/test-echo",
      payload: { name: "" },
      ...(await csrf(app)),
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.details[0]).toHaveProperty("message");
  });

  it("unexpected errors return INTERNAL without leaking internals", async () => {
    ({ app } = await testApp());
    app.get("/api/v1/test-crash", async () => {
      throw new Error("SELECT secret FROM table failed");
    });
    const res = await app.inject({ url: "/api/v1/test-crash" });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe("INTERNAL");
    expect(res.body).not.toContain("SELECT");
  });

  it("rejects bodies over the size limit", async () => {
    ({ app } = await testApp({ env: { BODY_LIMIT_BYTES: "100" } }));
    app.post("/api/v1/test-body", async () => ({ ok: true }));
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/test-body",
      payload: { text: "x".repeat(500) },
      ...(await csrf(app)),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("rate limits with the standard shape", async () => {
    ({ app } = await testApp({ env: { RATE_LIMIT_MAX: "2" } }));
    const codes: number[] = [];
    let last;
    for (let i = 0; i < 3; i++) {
      last = await app.inject({ url: "/api/v1/ready" });
      codes.push(last.statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
    expect(last!.json().error.code).toBe("RATE_LIMITED");
  });
});

describe("security", () => {
  it("sets helmet headers", async () => {
    ({ app } = await testApp());
    const res = await app.inject({ url: "/api/v1/health" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBeDefined();
  });

  it("allows only listed origins", async () => {
    ({ app } = await testApp());
    const ok = await app.inject({
      url: "/api/v1/health",
      headers: { origin: "http://localhost:5173" },
    });
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const bad = await app.inject({
      url: "/api/v1/health",
      headers: { origin: "https://evil.example" },
    });
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("serves API docs in development but never in production", async () => {
    ({ app } = await testApp({ env: { NODE_ENV: "development" } }));
    expect((await app.inject({ url: "/api/docs/json" })).json().openapi).toMatch(/^3/);
    await app.close();
    ({ app } = await testApp({
      env: {
        NODE_ENV: "production",
        ENABLE_API_DOCS: "true",
        SESSION_SECRET: "a-real-production-session-secret-0123456789",
        MFA_ENCRYPTION_KEY: "a-real-production-encryption-key-0123456789",
        MASTER_ENCRYPTION_KEY: "a-real-production-master-key-0123456789abc",
        ADVISOR_SERVICE_TOKEN: "a-real-production-advisor-token-0123456789",
        ADVISOR_SECRET: "a-real-production-advisor-secret-0123456789",
        ANTHROPIC_API_KEY: "placeholder-not-a-real-key",
        ADVISOR_MODEL_PROVIDER: "auto",
        DOCUMENT_STORAGE: "s3",
        DOCUMENT_SCANNER: "clamav",
        GOOGLE_SIGNIN_PROVIDER: "google",
        GOOGLE_CLIENT_ID: "placeholder-client.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "placeholder-not-a-real-secret",
        DOCUMENT_LOCAL_OCR: "tesseract",
        EVIDENCE_SIGNING_KEY: "a-real-production-evidence-key-0123456789",
        DOCUMENT_LINK_SECRET: "a-real-production-link-secret-0123456789",
        MASTER_KEY_PROVIDER: "kms",
        KMS_KEY_ID: "arn:aws:kms:ap-south-1:111122223333:key/00000000-0000-0000-0000-000000000000",
        VOICE_SPEECH_PROVIDER: "sarvam",
        SARVAM_API_KEY: "placeholder-not-a-real-key",
      },
    }));
    expect((await app.inject({ url: "/api/docs/json" })).statusCode).toBe(404);
  });
});

describe("logging", () => {
  it("includes the request id and hides personal data", async () => {
    let logs: string[];
    ({ app, logs } = await testApp());
    const res = await app.inject({
      url: "/api/v1/nope?phone=%2B919876500001&email=owner%40example.com",
      headers: { authorization: "Bearer abc.def", "x-request-id": "trace-log-12345" },
    });
    expect(res.statusCode).toBe(404);
    const out = logs.join("\n");
    expect(out).toContain('"requestId":"trace-log-12345"');
    // The URL is logged (redacted), so this test checks redaction, not absence.
    expect(out).toContain('"url":"/api/v1/nope?phone=[PHONE]&email=[EMAIL]"');
    expect(out).not.toMatch(/9876500001|owner@example\.com|owner%40example|abc\.def/);
  });
});

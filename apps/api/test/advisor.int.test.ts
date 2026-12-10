/** AI advisor API: settings, knowledge, conversations, drafts, the web chat widget and the voice gateway. */
import { randomUUID } from "node:crypto";
import { signToken } from "@eigen/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProject, crmCompany, expectStatus, upload } from "./crm-helpers.ts";
import { api, errorCode, type IntApp, intApp } from "./int-helpers.ts";
import { testEnv } from "./helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
const env = testEnv();
const ORIGIN = "https://homes.example.com";
const SERVICE = { "x-advisor-service-token": env.ADVISOR_SERVICE_TOKEN };

beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

/** A site key for homes.example.com, chosen for the widget, with the web chat in `mode`. */
async function widgetFor(company: typeof a, mode: "AI_REPLIES" | "AI_DRAFTS" | "OFF") {
  const key = expectStatus(
    await company.owner.browser.post(api("/crm/lead-capture-keys"), {
      name: `Chat ${randomUUID().slice(0, 4)}`,
      allowedDomains: ["homes.example.com"],
      consentText: { en: "I agree to the privacy notice.", hi: "मैं गोपनीयता सूचना से सहमत हूँ।" },
      consentVersion: "2026-12",
    }),
    201,
  ) as { id: string; siteKey: string };
  expectStatus(
    await company.owner.browser.put(api("/advisor/settings"), {
      webChatMode: mode,
      widgetSiteKeyId: key.id,
    }),
    200,
  );
  return key;
}

const pub = (
  method: "GET" | "POST",
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  t.app.inject({
    method,
    url: api(url),
    headers: { origin: ORIGIN, ...headers },
    ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
  });

async function startChat(siteKey: string) {
  return expectStatus(
    await pub("POST", "/public/advisor/session", { siteKey, consent: true, locale: "en" }),
    200,
  ) as { token: string; sessionId: string };
}

describe("advisor settings and permissions", () => {
  it("owners change settings; agents cannot; viewers see the dashboard", async () => {
    const s = expectStatus(await a.owner.browser.get(api("/advisor/settings")), 200);
    expect(s.advisorName).toBeTruthy();
    expect(s.usingFakeModel).toBe(true);
    const updated = expectStatus(
      await a.owner.browser.put(api("/advisor/settings"), {
        advisorName: "Meera",
        monthlyBudgetMinor: "300000",
        serviceCities: [" Bengaluru "],
      }),
      200,
    );
    expect(updated.advisorName).toBe("Meera");
    expect(updated.serviceCities).toEqual(["Bengaluru"]);
    expect(updated.monthlyBudgetMinor).toBe("300000");
    expect(
      errorCode(await a.agent1.browser.put(api("/advisor/settings"), { advisorName: "X" })),
    ).toBe("FORBIDDEN");
    expect(
      errorCode(
        await a.owner.browser.put(api("/advisor/settings"), {
          workStartMinute: 1200,
          workEndMinute: 600,
        }),
      ),
    ).toBe("VALIDATION_FAILED");
    const dash = expectStatus(await a.viewer.browser.get(api("/advisor/dashboard")), 200);
    expect(dash.budgetMinor).toBe("300000");
    expect(errorCode(await a.agent1.browser.get(api("/advisor/dashboard")))).toBe("FORBIDDEN");
    // Company B still has its own defaults.
    const other = expectStatus(await b.owner.browser.get(api("/advisor/settings")), 200);
    expect(other.advisorName).not.toBe("Meera");
    expect(other.serviceCities).toEqual([]);
  });

  it("visit slots are set per project by admins", async () => {
    const project = await createProject(a.owner.browser);
    expectStatus(
      await a.owner.browser.put(api(`/advisor/visit-slots/${project.id}`), {
        days: [1, 2, 3, 4, 5],
        startMinute: 600,
        endMinute: 1020,
        slotMinutes: 60,
        maxPerSlot: 2,
        hostUserIds: [],
        isActive: true,
      }),
      200,
    );
    const list = expectStatus(await a.manager.browser.get(api("/advisor/visit-slots")), 200);
    expect(list.items.find((x: { projectId: string }) => x.projectId === project.id)).toMatchObject(
      {
        configured: true,
        endMinute: 1020,
      },
    );
    expect(
      (
        await b.owner.browser.put(api(`/advisor/visit-slots/${project.id}`), {
          days: [1],
          startMinute: 600,
          endMinute: 700,
          slotMinutes: 30,
          maxPerSlot: 1,
          hostUserIds: [],
          isActive: true,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe("knowledge base", () => {
  it("FAQs are per company and searchable; files are checked", async () => {
    const faq = expectStatus(
      await a.manager.browser.post(api("/advisor/knowledge/faqs"), {
        question: "Is there a clubhouse at Test Heights?",
        answer: "Yes, a clubhouse with a pool and a gym opens with phase one.",
        locale: "en",
        tags: [],
        shareable: true,
      }),
      201,
    );
    expect(faq.status).toBe("PENDING");
    const mine = expectStatus(await a.owner.browser.get(api("/advisor/knowledge?kind=FAQ")), 200);
    expect(mine.items.map((s: { id: string }) => s.id)).toContain(faq.id);
    const theirs = expectStatus(await b.owner.browser.get(api("/advisor/knowledge")), 200);
    expect(theirs.items.map((s: { id: string }) => s.id)).not.toContain(faq.id);
    expect(
      (await b.owner.browser.patch(api(`/advisor/knowledge/${faq.id}`), { tags: ["x"] }))
        .statusCode,
    ).toBe(404);
    expect(errorCode(await a.agent1.browser.get(api("/advisor/knowledge")))).toBe("FORBIDDEN");
    const fake = await upload(a.owner.browser, api("/advisor/knowledge/files"), {
      name: "brochure.pdf",
      type: "application/pdf",
      content: "not really a pdf",
    });
    expect(errorCode(fake)).toBe("KNOWLEDGE_FILE_INVALID");
    const txt = expectStatus(
      await upload(a.owner.browser, api("/advisor/knowledge/files"), {
        name: "parking.txt",
        type: "text/plain",
        content: "Every flat gets one covered parking space.",
      }),
      201,
    );
    expect(txt.kind).toBe("FILE");
    expect(
      [...t.storage.files.keys()].some((k) => k.startsWith(`orgs/${a.orgId}/knowledge/`)),
    ).toBe(true);
    expectStatus(await a.owner.browser.delete(api(`/advisor/knowledge/${txt.id}`)), 200);
  });
});

describe("web chat widget", () => {
  it("checks the site key, the page's domain and consent", async () => {
    const key = await widgetFor(a, "AI_REPLIES");
    const config = expectStatus(
      await pub("GET", `/public/advisor/config?siteKey=${key.siteKey}`),
      200,
    );
    expect(config).toMatchObject({ enabled: true, consentVersion: "2026-12" });
    expect(config.consentText.hi).toContain("सहमत");
    expect(
      errorCode(
        await pub("GET", `/public/advisor/config?siteKey=${key.siteKey}`, undefined, {
          origin: "https://evil.example.net",
        }),
      ),
    ).toBe("SITE_KEY_INVALID");
    expect(
      errorCode(
        await pub("POST", "/public/advisor/session", { siteKey: key.siteKey, consent: false }),
      ),
    ).toBe("CONSENT_REQUIRED");
    expect(
      errorCode(
        await pub("POST", "/public/advisor/session", {
          siteKey: key.siteKey,
          consent: true,
          website: "bot.example",
        }),
      ),
    ).toBe("SITE_KEY_INVALID");
    expect(
      errorCode(
        await pub("GET", "/public/advisor/messages", undefined, { "x-widget-token": "nope.nope" }),
      ),
    ).toBe("WIDGET_TOKEN_INVALID");
  });

  it("a visitor chats with the advisor (JSON and streamed) and sees only visible messages", async () => {
    const key = await widgetFor(a, "AI_REPLIES");
    const chat = await startChat(key.siteKey);
    const headers = { "x-widget-token": chat.token };
    const sent = expectStatus(
      await pub("POST", "/public/advisor/messages", { text: "Hello" }, headers),
      200,
    );
    expect(sent.customer.text).toBe("Hello");
    expect(sent.reply?.role).toBe("ADVISOR");
    expect(sent.reply.text.length).toBeGreaterThan(0);

    const streamed = await pub(
      "POST",
      "/public/advisor/messages",
      { text: "Namaste" },
      { ...headers, accept: "text/event-stream" },
    );
    expect(streamed.statusCode).toBe(200);
    expect(streamed.headers["content-type"]).toContain("text/event-stream");
    expect(streamed.body).toContain("event: message");
    expect(streamed.body).toContain("event: done");

    const transcript = expectStatus(
      await pub("GET", "/public/advisor/messages", undefined, headers),
      200,
    );
    expect(transcript.items.length).toBeGreaterThanOrEqual(4);
    expect(transcript.items.every((m: { role: string }) => m.role !== "SYSTEM")).toBe(true);

    // The team sees the conversation; the other company does not.
    const s = expectStatus(
      await a.owner.browser.get(api(`/advisor/sessions/${chat.sessionId}`)),
      200,
    );
    expect(s.channel).toBe("WEB_CHAT");
    expect(s.turns.length).toBeGreaterThanOrEqual(2);
    expect((await b.owner.browser.get(api(`/advisor/sessions/${chat.sessionId}`))).statusCode).toBe(
      404,
    );

    // A team member takes over and replies; the visitor sees the reply.
    expectStatus(
      await a.owner.browser.post(api(`/advisor/sessions/${chat.sessionId}/reply`), {
        text: "Hi, Ravi here.",
      }),
      200,
    );
    const after = expectStatus(
      await pub("GET", "/public/advisor/messages", undefined, headers),
      200,
    );
    expect(after.withTeam).toBe(true);
    expect(after.items.at(-1)).toMatchObject({ role: "HUMAN", text: "Hi, Ravi here." });
    // While a person owns the chat the advisor stays silent.
    const quiet = expectStatus(
      await pub("POST", "/public/advisor/messages", { text: "Hello" }, headers),
      200,
    );
    expect(quiet.reply).toBeNull();
  });

  it("uploads: real JPG/PNG/PDF only, five per chat", async () => {
    const key = await widgetFor(a, "AI_REPLIES");
    const chat = await startChat(key.siteKey);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const send = (file: { name: string; type: string; content: Buffer | string }) => {
      const boundary = `----w${randomUUID().replace(/-/g, "")}`;
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
        ),
        Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return t.app.inject({
        method: "POST",
        url: api("/public/advisor/uploads"),
        headers: {
          origin: ORIGIN,
          "x-widget-token": chat.token,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });
    };
    expect(errorCode(await send({ name: "x.png", type: "image/png", content: "<script>" }))).toBe(
      "UPLOAD_REJECTED",
    );
    expect(
      errorCode(await send({ name: "x.exe", type: "application/octet-stream", content: "MZ" })),
    ).toBe("UPLOAD_REJECTED");
    for (let i = 0; i < 5; i++) {
      const ok = expectStatus(
        await send({ name: `plan-${i}.png`, type: "image/png", content: png }),
        200,
      );
      expect(ok.media).toMatchObject({ type: "image/png", url: null });
    }
    expect(errorCode(await send({ name: "six.png", type: "image/png", content: png }))).toBe(
      "UPLOAD_REJECTED",
    );
  });

  it("drafts wait for a person; approval shows them to the visitor once", async () => {
    const key = await widgetFor(b, "AI_DRAFTS");
    const chat = await startChat(key.siteKey);
    const headers = { "x-widget-token": chat.token };
    const sent = expectStatus(
      await pub("POST", "/public/advisor/messages", { text: "Hello" }, headers),
      200,
    );
    expect(sent.reply).toBeNull();
    const before = expectStatus(
      await pub("GET", "/public/advisor/messages", undefined, headers),
      200,
    );
    expect(before.items.some((m: { role: string }) => m.role === "ADVISOR")).toBe(false);
    const list = expectStatus(
      await b.manager.browser.get(api("/advisor/sessions?drafts=true")),
      200,
    );
    expect(list.items.map((s: { id: string }) => s.id)).toContain(chat.sessionId);
    const detail = expectStatus(
      await b.owner.browser.get(api(`/advisor/sessions/${chat.sessionId}`)),
      200,
    );
    const draft = detail.messages.find((m: { status: string }) => m.status === "DRAFT");
    expect(draft).toBeTruthy();
    expect(
      errorCode(
        await b.viewer.browser.post(api(`/advisor/messages/${draft.id}/decision`), {
          decision: "APPROVE",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      (
        await a.owner.browser.post(api(`/advisor/messages/${draft.id}/decision`), {
          decision: "APPROVE",
        })
      ).statusCode,
    ).toBe(404);
    const approved = expectStatus(
      await b.owner.browser.post(api(`/advisor/messages/${draft.id}/decision`), {
        decision: "APPROVE",
        text: "Hello! How can I help?",
      }),
      200,
    );
    expect(approved).toMatchObject({ status: "APPROVED", text: "Hello! How can I help?" });
    expect(
      errorCode(
        await b.owner.browser.post(api(`/advisor/messages/${draft.id}/decision`), {
          decision: "REJECT",
        }),
      ),
    ).toBe("DRAFT_NOT_PENDING");
    const after = expectStatus(
      await pub("GET", "/public/advisor/messages", undefined, headers),
      200,
    );
    expect(after.items.at(-1)).toMatchObject({ role: "ADVISOR", text: "Hello! How can I help?" });
    expectStatus(
      await b.owner.browser.post(api(`/advisor/messages/${draft.id}/feedback`), { feedback: "UP" }),
      200,
    );
  });

  it("refuses to start when the web chat is off; the offline form saves an enquiry", async () => {
    const key = await widgetFor(a, "OFF");
    expect(
      expectStatus(await pub("GET", `/public/advisor/config?siteKey=${key.siteKey}`), 200),
    ).toMatchObject({
      enabled: false,
      offline: true,
    });
    expect(
      errorCode(
        await pub("POST", "/public/advisor/session", { siteKey: key.siteKey, consent: true }),
      ),
    ).toBe("ADVISOR_OFF");
    const phone = `+9190000${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
    expectStatus(
      await pub("POST", "/public/advisor/offline", {
        siteKey: key.siteKey,
        name: "Offline Visitor",
        phone,
        message: "Please call me about 3 BHK.",
        consent: true,
      }),
      200,
    );
    const found = expectStatus(
      await a.owner.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
      200,
    );
    expect(found.total).toBe(1);
  });
});

describe("shared file links", () => {
  it("work only for shareable files of that company and when signed", async () => {
    const files = await t.db.withOrg(a.orgId, async (tx) => {
      const project = await tx.project.create({
        data: { organizationId: a.orgId, name: "Link Heights", city: "Pune" },
      });
      const make = (shareable: boolean) =>
        tx.crmFile.create({
          data: {
            organizationId: a.orgId,
            entityType: "PROJECT",
            entityId: project.id,
            kind: "BROCHURE",
            fileName: "brochure.pdf",
            contentType: "application/pdf",
            sizeBytes: 9,
            storageKey: `orgs/${a.orgId}/files/${randomUUID()}`,
            shareable,
          },
        });
      return { open: await make(true), closed: await make(false) };
    });
    t.storage.files.set(files.open.storageKey, {
      body: Buffer.from("%PDF-1.7"),
      contentType: "application/pdf",
    });
    t.storage.files.set(files.closed.storageKey, {
      body: Buffer.from("%PDF-1.7"),
      contentType: "application/pdf",
    });
    const link = (o: string, f: string, ttl = 60_000) =>
      signToken(env.ADVISOR_SECRET, "advisor-media", { o, f }, ttl);
    const get = (token: string) =>
      t.app.inject({
        method: "GET",
        url: api(`/public/advisor/media?token=${encodeURIComponent(token)}`),
      });
    const ok = await get(link(a.orgId, files.open.id));
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/pdf");
    expect((await get(link(a.orgId, files.closed.id))).statusCode).toBe(404);
    expect((await get(link(b.orgId, files.open.id))).statusCode).toBe(404);
    expect((await get(link(a.orgId, files.open.id, -1000))).statusCode).toBe(404);
    expect((await get(`${link(a.orgId, files.open.id)}x`)).statusCode).toBe(404);
  });
});

describe("voice gateway", () => {
  it("needs the service token and a call token; runs turns and tools for that call only", async () => {
    expect(
      errorCode(await t.app.inject({ method: "GET", url: api("/internal/advisor/tools") })),
    ).toBe("ADVISOR_TOKEN_INVALID");
    expect(
      errorCode(
        await t.app.inject({
          method: "GET",
          url: api("/internal/advisor/tools"),
          headers: { "x-advisor-service-token": "wrong" },
        }),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");
    const tools = expectStatus(
      await t.app.inject({ method: "GET", url: api("/internal/advisor/tools"), headers: SERVICE }),
      200,
    );
    const names = tools.tools.map((x: { name: string }) => x.name);
    expect(names).toContain("search_properties");
    expect(names).not.toContain("handoff_to_human");

    const started = expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/conversations"),
        headers: SERVICE,
        payload: { organizationId: a.orgId, locale: "en" },
      }),
      200,
    );
    const callHeaders = { ...SERVICE, "x-advisor-conversation-token": started.conversationToken };
    const tool = expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/tools/search_properties"),
        headers: callHeaders,
        payload: { input: { city: "Pune" } },
      }),
      200,
    );
    expect(tool.ok).toBe(true);
    const blocked = expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/tools/handoff_to_human"),
        headers: callHeaders,
        payload: { input: {} },
      }),
      200,
    );
    expect(blocked.errorCode).toBe("NOT_ALLOWED");
    const booking = expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/tools/get_my_booking_summary"),
        headers: callHeaders,
        payload: { input: {} },
      }),
      200,
    );
    expect(booking.errorCode).toBe("NEEDS_CUSTOMER");
    // The call token alone (without the service token) is not enough.
    expect(
      errorCode(
        await t.app.inject({
          method: "POST",
          url: api("/internal/advisor/messages"),
          headers: { "x-advisor-conversation-token": started.conversationToken },
          payload: { text: "Hello" },
        }),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");
    const turn = expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/messages"),
        headers: callHeaders,
        payload: { text: "Hello" },
      }),
      200,
    );
    // Voice is OFF for this company, so the advisor stays silent.
    expect(turn.outcome).toBe("SILENT");
    expectStatus(
      await t.app.inject({
        method: "POST",
        url: api("/internal/advisor/conversations/end"),
        headers: callHeaders,
      }),
      200,
    );
  });
});

describe("playground", () => {
  it("tests the advisor without changing anything; only the tester sees their session", async () => {
    const started = expectStatus(
      await a.manager.browser.post(api("/advisor/playground/sessions"), { locale: "en" }),
      200,
    );
    const res = expectStatus(
      await a.manager.browser.post(
        api(`/advisor/playground/sessions/${started.sessionId}/messages`),
        { text: "Hello" },
      ),
      200,
    );
    expect(res.outcome).toBe("REPLIED");
    expect(res.reply.text.length).toBeGreaterThan(0);
    expect(
      (
        await a.owner.browser.post(
          api(`/advisor/playground/sessions/${started.sessionId}/messages`),
          { text: "Hello" },
        )
      ).statusCode,
    ).toBe(404);
    expect(errorCode(await a.agent1.browser.post(api("/advisor/playground/sessions"), {}))).toBe(
      "FORBIDDEN",
    );
  });
});

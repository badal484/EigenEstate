import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSharedEmailConnection,
  installStarterTemplates,
  notifyUser,
  recordInbound,
} from "@eigen/db";
import {
  connectionWebhookKey,
  EIGEN_SIGNATURE_HEADER,
  hmacHex,
  metaSignature,
  signToken,
  unsubscribeSigningKey,
} from "@eigen/shared/node";
import { api, errorCode, type IntApp, intApp, ownerQuery } from "./int-helpers.ts";
import { createContact, crmCompany, expectStatus, fakePhone } from "./crm-helpers.ts";

const MASTER = "local-dev-only-master-key-for-tests";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
type State = { connections: Array<{ id: string; channel: string; provider: string }> };
let whatsappA: string;

beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
  // The worker installs the starter templates when a company is created; no worker runs here.
  for (const orgId of [a.orgId, b.orgId]) {
    await t.db.withOrg(orgId, (tx) => installStarterTemplates(tx, orgId));
  }
  const state = expectStatus(await a.owner.browser.post(api("/simulator/connect")), 200) as State;
  whatsappA = state.connections.find((c) => c.channel === "WHATSAPP")!.id;
  expectStatus(await b.owner.browser.post(api("/simulator/connect")), 200);
});
afterAll(async () => t?.close());

/** SQL inside one company (tables with Row-Level Security show nothing to the owner role). */
async function orgRows(
  orgId: string,
  sql: string,
  ...params: unknown[]
): Promise<Record<string, unknown>[]> {
  return t.db.withOrg(orgId, (tx) => tx.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...params));
}

/** A customer writes on WhatsApp (as the worker would record it from a webhook). */
async function inbound(orgId: string, connectionId: string, from = fakePhone(), text = "Hello") {
  return t.db.withOrg(orgId, async (tx) => {
    const connection = await tx.channelConnection.findUniqueOrThrow({
      where: { id: connectionId },
    });
    return recordInbound(tx, {
      organizationId: orgId,
      connection,
      channel: "WHATSAPP",
      from,
      profileName: "Test Buyer",
      text,
      providerMessageId: `wamid.test-${randomUUID()}`,
      at: new Date(),
    });
  });
}

const metaBody = (id = randomUUID()) =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "x",
        changes: [{ field: "messages", value: { statuses: [{ id, status: "delivered" }] } }],
      },
    ],
  });

describe("channels and secrets", () => {
  it("encrypts provider secrets and never returns or records them", async () => {
    const secret = "smtp-password-for-tests-9876";
    const browser = a.owner.browser;
    // The simulator connected fake email; disconnect it to connect SMTP.
    const list = expectStatus(await browser.get(api("/channels")), 200) as Array<{
      id: string;
      channel: string;
    }>;
    const email = list.find((c) => c.channel === "EMAIL")!;
    expectStatus(await browser.delete(api(`/channels/${email.id}`)), 200);
    const res = await browser.post(api("/channels"), {
      channel: "EMAIL",
      provider: "SMTP",
      name: "Office mail",
      values: {
        host: "smtp.example.com",
        port: 587,
        fromEmail: "sales@example.com",
        fromName: "Sales",
        password: secret,
      },
    });
    const created = expectStatus(res, 200) as { id: string; secretHints: Record<string, string> };
    expect(created.secretHints.password).toBe("••••9876");
    expect(res.body).not.toContain(secret);
    expect((await browser.get(api("/channels"))).body).not.toContain(secret);

    const row = await orgRows(
      a.orgId,
      "SELECT encrypted_secrets::text AS s FROM channel_connections WHERE id = $1::uuid",
      created.id,
    );
    expect(row[0]!.s).not.toContain(secret);
    expect(row[0]!.s).toContain("enc:");
    const events = await ownerQuery(
      "SELECT count(*)::int AS n FROM outbox_events WHERE organization_id = $1 AND payload::text LIKE $2",
      [a.orgId, `%${secret}%`],
    );
    expect(events.rows[0].n).toBe(0);
    const audit = await orgRows(
      a.orgId,
      "SELECT count(*)::int AS n FROM audit_events WHERE metadata::text LIKE $1",
      `%${secret}%`,
    );
    expect(audit[0]!.n).toBe(0);
  });

  it("connecting the company's own email replaces Eigen Estate's shared sender (ADR 0074)", async () => {
    const c = await crmCompany(t);
    const shared = await t.db.withOrg(c.orgId, (tx) => ensureSharedEmailConnection(tx, c.orgId));
    expect(shared?.provider).toBe("EIGEN");
    const res = await c.owner.browser.post(api("/channels"), {
      channel: "EMAIL",
      provider: "SMTP",
      name: "Office mail",
      values: {
        host: "smtp.example.com",
        port: 587,
        fromEmail: "sales@example.com",
        fromName: "Sales",
      },
    });
    expect(expectStatus(res, 200)).toMatchObject({ provider: "SMTP", status: "ACTIVE" });
    const old = await t.db.withOrg(c.orgId, (tx) =>
      tx.channelConnection.findUniqueOrThrow({ where: { id: shared!.id } }),
    );
    expect(old.status).toBe("DISCONNECTED");
    // Any other existing connection still has to be disconnected first.
    const again = await c.owner.browser.post(api("/channels"), {
      channel: "EMAIL",
      provider: "SMTP",
      name: "Second",
      values: { host: "smtp.example.com", port: 587, fromEmail: "x@example.com", fromName: "X" },
    });
    expect(again.statusCode).toBe(409);
  });

  it("only people who manage channels can see them", async () => {
    expect((await a.agent1.browser.get(api("/channels"))).statusCode).toBe(403);
    expect((await a.manager.browser.get(api("/channels"))).statusCode).toBe(403);
    expect((await a.viewer.browser.get(api("/messages"))).statusCode).toBe(200);
  });
});

describe("company isolation", () => {
  it("another company gets not found for messages, conversations and templates", async () => {
    const r = await inbound(a.orgId, whatsappA);
    const templates = expectStatus(await a.owner.browser.get(api("/templates")), 200) as Array<{
      id: string;
    }>;
    const other = b.owner.browser;
    expect((await other.get(api(`/messages/${r.message.id}`))).statusCode).toBe(404);
    expect(
      (await other.get(api(`/inbox/conversations/${r.message.conversationId}`))).statusCode,
    ).toBe(404);
    expect((await other.get(api(`/templates/${templates[0]!.id}`))).statusCode).toBe(404);
    const list = expectStatus(await other.get(api("/messages?limit=100")), 200) as {
      items: Array<{ id: string }>;
    };
    expect(list.items.map((m) => m.id)).not.toContain(r.message.id);
  });
});

describe("shared inbox", () => {
  it("an agent sees only conversations of their own contacts", async () => {
    const r = await inbound(a.orgId, whatsappA);
    await t.db.withOrg(a.orgId, (tx) =>
      tx.contact.update({ where: { id: r.contactId }, data: { ownerUserId: a.agent1.user.id } }),
    );
    const mine = expectStatus(
      await a.agent1.browser.get(api("/inbox/conversations?limit=100")),
      200,
    ) as {
      items: Array<{ id: string; address: string }>;
    };
    expect(mine.items.map((c) => c.id)).toContain(r.message.conversationId);
    // Phone numbers are masked in lists.
    expect(mine.items[0]!.address).toContain("••••");
    const theirs = expectStatus(
      await a.agent2.browser.get(api("/inbox/conversations?limit=100")),
      200,
    ) as {
      items: Array<{ id: string }>;
    };
    expect(theirs.items.map((c) => c.id)).not.toContain(r.message.conversationId);
    expect(
      (await a.agent2.browser.get(api(`/inbox/conversations/${r.message.conversationId}`)))
        .statusCode,
    ).toBe(404);
  });

  it("replies with free text inside the 24-hour window and marks the conversation read", async () => {
    const r = await inbound(a.orgId, whatsappA);
    const detail = expectStatus(
      await a.owner.browser.get(api(`/inbox/conversations/${r.message.conversationId}`)),
      200,
    ) as { unreadCount: number; windowEndsAt: string | null; messages: unknown[] };
    expect(detail.unreadCount).toBe(0);
    expect(detail.windowEndsAt).not.toBeNull();
    const reply = expectStatus(
      await a.owner.browser.post(api(`/inbox/conversations/${r.message.conversationId}/reply`), {
        text: "Thank you, we will call you shortly.",
        idempotencyKey: randomUUID(),
      }),
      200,
    ) as { status: string; channel: string };
    expect(reply.channel).toBe("WHATSAPP");
    expect(["QUEUED", "SCHEDULED"]).toContain(reply.status);
    expectStatus(
      await a.owner.browser.post(api(`/inbox/conversations/${r.message.conversationId}/notes`), {
        body: "Prefers evening calls",
      }),
      200,
    );
  });

  it("STOP from a customer withdraws marketing consent at once", async () => {
    const r = await inbound(a.orgId, whatsappA, fakePhone(), "STOP");
    expect(r.keyword).toBe("OPT_OUT");
    const rows = await orgRows(
      a.orgId,
      "SELECT status::text FROM consent_records WHERE contact_id = $1::uuid AND purpose = 'MARKETING' ORDER BY recorded_at DESC LIMIT 1",
      r.contactId,
    );
    expect(rows[0]!.status).toBe("WITHDRAWN");
  });
});

describe("sending through the hub", () => {
  it("a contact without consent is blocked with reasons, never queued", async () => {
    const contact = await createContact(a.owner.browser);
    const res = expectStatus(
      await a.owner.browser.post(api("/messages/send"), {
        contactId: contact.id,
        templateKey: "new_project_launch",
        purpose: "MARKETING",
        variables: { project_name: "Test Heights" },
        idempotencyKey: randomUUID(),
      }),
      200,
    ) as { status: string; reasons: unknown[]; history: unknown[] };
    expect(res.status).toBe("BLOCKED");
    expect(res.reasons.length).toBeGreaterThan(0);
    expect(res.history.length).toBe(1);
  });

  it("refuses a template used for the wrong purpose", async () => {
    const contact = await createContact(a.owner.browser);
    const res = await a.owner.browser.post(api("/messages/send"), {
      contactId: contact.id,
      templateKey: "new_project_launch",
      purpose: "SERVICE",
      idempotencyKey: randomUUID(),
    });
    expect(res.statusCode).toBe(400);
    expect(errorCode(res)).toBe("PURPOSE_MISMATCH");
  });

  it("the same request twice creates one message", async () => {
    const contact = await createContact(a.owner.browser);
    const body = {
      contactId: contact.id,
      templateKey: "new_project_launch",
      purpose: "MARKETING",
      variables: { project_name: "Test Heights" },
      idempotencyKey: randomUUID(),
    };
    const one = expectStatus(await a.owner.browser.post(api("/messages/send"), body), 200) as {
      id: string;
    };
    const two = expectStatus(await a.owner.browser.post(api("/messages/send"), body), 200) as {
      id: string;
    };
    expect(two.id).toBe(one.id);
  });
});

describe("provider webhooks", () => {
  const url = () => api(`/public/webhooks/whatsapp/${whatsappA}`);
  const post = (body: string, signature: string) =>
    t.app.inject({
      method: "POST",
      url: url(),
      payload: body,
      headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    });

  it("rejects a wrong signature and stores nothing", async () => {
    const body = metaBody();
    const res = await post(body, metaSignature(body, "not-the-key"));
    expect(res.statusCode).toBe(401);
    expect(errorCode(res)).toBe("WEBHOOK_SIGNATURE_INVALID");
    const n = await orgRows(
      a.orgId,
      "SELECT count(*)::int AS n FROM webhook_events WHERE payload::text LIKE $1",
      `%${JSON.parse(body).entry[0].changes[0].value.statuses[0].id}%`,
    );
    expect(n[0]!.n).toBe(0);
  });

  it("stores a signed call once, even when it is replayed", async () => {
    const body = metaBody();
    const key = connectionWebhookKey(MASTER, whatsappA);
    const first = await post(body, metaSignature(body, key));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ ok: true, duplicate: false });
    const again = await post(body, metaSignature(body, key));
    expect(again.json()).toMatchObject({ ok: true, duplicate: true });
    const rows = await orgRows(
      a.orgId,
      "SELECT id::text FROM webhook_events WHERE connection_id = $1::uuid AND payload::text LIKE $2",
      whatsappA,
      `%${JSON.parse(body).entry[0].changes[0].value.statuses[0].id}%`,
    );
    expect(rows).toHaveLength(1);
    const events = await ownerQuery(
      "SELECT count(*)::int AS n FROM outbox_events WHERE type = 'webhook.received' AND payload->>'webhookEventId' = $1",
      [rows[0]!.id],
    );
    expect(events.rows[0].n).toBe(1);
  });

  it("a connection id from the wrong channel or an unknown id is not found", async () => {
    const body = metaBody();
    const unknown = await t.app.inject({
      method: "POST",
      url: api(`/public/webhooks/whatsapp/${randomUUID()}`),
      payload: body,
      headers: { "content-type": "application/json" },
    });
    expect(unknown.statusCode).toBe(404);
    const wrongKind = await t.app.inject({
      method: "POST",
      url: api(`/public/webhooks/sms/${whatsappA}`),
      payload: body,
      headers: { "content-type": "application/json" },
    });
    expect(wrongKind.statusCode).toBe(404);
  });

  it("email bounce reports need our own signature", async () => {
    const channels = expectStatus(await b.owner.browser.get(api("/channels")), 200) as Array<{
      id: string;
      channel: string;
    }>;
    const emailB = channels.find((c) => c.channel === "EMAIL")!.id;
    const body = JSON.stringify({ event: "bounce", email: "bounced@example.com" });
    const bad = await t.app.inject({
      method: "POST",
      url: api(`/public/webhooks/email/${emailB}`),
      payload: body,
      headers: { "content-type": "application/json", [EIGEN_SIGNATURE_HEADER]: "00" },
    });
    expect(bad.statusCode).toBe(401);
    const good = await t.app.inject({
      method: "POST",
      url: api(`/public/webhooks/email/${emailB}`),
      payload: body,
      headers: {
        "content-type": "application/json",
        [EIGEN_SIGNATURE_HEADER]: hmacHex(body, connectionWebhookKey(MASTER, emailB)),
      },
    });
    expect(good.statusCode).toBe(200);
  });

  it("answers Meta's verification challenge only with the right token", async () => {
    const token = connectionWebhookKey(MASTER, whatsappA);
    const ok = await t.app.inject({
      url: `${url()}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("12345");
    const bad = await t.app.inject({
      url: `${url()}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`,
    });
    expect(bad.statusCode).toBe(401);
  });
});

describe("unsubscribe link", () => {
  it("withdraws marketing email consent once, without logging in", async () => {
    const contact = await createContact(a.owner.browser, {
      emails: [{ email: "buyer.unsub@example.com" }],
    });
    const token = signToken(
      { o: a.orgId, c: contact.id, ch: "EMAIL" },
      unsubscribeSigningKey(MASTER),
    );
    const info = expectStatus(
      await t.app.inject({ url: api(`/public/unsubscribe?t=${encodeURIComponent(token)}`) }),
      200,
    ) as { email: string; unsubscribed: boolean };
    expect(info.unsubscribed).toBe(false);
    expect(info.email).toBe("b•••@example.com");
    const post = () =>
      t.app.inject({
        method: "POST",
        url: api(`/public/unsubscribe?t=${encodeURIComponent(token)}`),
        payload: "List-Unsubscribe=One-Click",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
    expect((await post()).json()).toMatchObject({ unsubscribed: true });
    expect((await post()).json()).toMatchObject({ unsubscribed: true });
    const rows = await orgRows(
      a.orgId,
      "SELECT status::text FROM consent_records WHERE contact_id = $1::uuid AND channel = 'EMAIL' AND purpose = 'MARKETING'",
      contact.id,
    );
    expect(rows.map((r) => r.status)).toEqual(["WITHDRAWN"]);
  });

  it("refuses a changed or foreign link", async () => {
    const contact = await createContact(a.owner.browser);
    const token = signToken({ o: a.orgId, c: contact.id, ch: "EMAIL" }, "some-other-key");
    const res = await t.app.inject({
      url: api(`/public/unsubscribe?t=${encodeURIComponent(token)}`),
    });
    expect(res.statusCode).toBe(400);
    expect(errorCode(res)).toBe("LINK_INVALID");
    // A real token for company A's contact claiming company B finds nothing.
    const swapped = signToken(
      { o: b.orgId, c: contact.id, ch: "EMAIL" },
      unsubscribeSigningKey(MASTER),
    );
    const res2 = await t.app.inject({
      url: api(`/public/unsubscribe?t=${encodeURIComponent(swapped)}`),
    });
    expect(res2.statusCode).toBe(400);
  });
});

describe("bell notifications", () => {
  const notify = (orgId: string, userId: string, title = "New lead") =>
    t.db.withOrg(orgId, (tx) =>
      notifyUser(tx, {
        organizationId: orgId,
        userId,
        kind: "LEAD_ASSIGNED",
        title,
        link: "/crm/contacts",
      }),
    );

  it("shows a person only their own notifications", async () => {
    await notify(a.orgId, a.agent1.user.id, "For agent one");
    const mine = expectStatus(await a.agent1.browser.get(api("/notifications")), 200) as {
      items: Array<{ id: string; title: string }>;
      unread: number;
    };
    expect(mine.items.map((n) => n.title)).toContain("For agent one");
    expect(mine.unread).toBeGreaterThan(0);
    const other = expectStatus(await a.agent2.browser.get(api("/notifications")), 200) as {
      items: Array<{ title: string }>;
    };
    expect(other.items.map((n) => n.title)).not.toContain("For agent one");
    expect(
      (await a.agent2.browser.post(api(`/notifications/${mine.items[0]!.id}/read`))).statusCode,
    ).toBe(404);
    expectStatus(await a.agent1.browser.post(api("/notifications/read-all")), 200);
    const after = expectStatus(await a.agent1.browser.get(api("/notifications")), 200) as {
      unread: number;
    };
    expect(after.unread).toBe(0);
  });

  it("saves preferences per kind and the daily summary time", async () => {
    const browser = a.manager.browser;
    const prefs = expectStatus(await browser.get(api("/notifications/preferences")), 200) as {
      kinds: Array<{ kind: string; delivery: string }>;
      digestMinute: number;
    };
    expect(prefs.digestMinute).toBe(18 * 60);
    const kinds = prefs.kinds.map((k) =>
      k.kind === "TASK_DUE" ? { ...k, delivery: "DIGEST" } : k,
    );
    expectStatus(
      await browser.put(api("/notifications/preferences"), { kinds, digestMinute: 8 * 60 }),
      200,
    );
    const again = expectStatus(
      await browser.get(api("/notifications/preferences")),
      200,
    ) as typeof prefs;
    expect(again.digestMinute).toBe(480);
    expect(again.kinds.find((k) => k.kind === "TASK_DUE")!.delivery).toBe("DIGEST");
  });

  it("the live stream says 'changed' when a notification arrives", async () => {
    const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
    const controller = new AbortController();
    const res = await fetch(`${address}${api("/notifications/stream")}`, {
      headers: { cookie: `eigen_session=${a.viewer.browser.sessionCookie}` },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const read = async (until: string) => {
      const deadline = Date.now() + 10_000;
      while (!text.includes(until) && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value);
      }
      return text.includes(until);
    };
    expect(await read("event: ready")).toBe(true);
    // Wait until the bus is listening, then create a notification for this person.
    await new Promise((r) => setTimeout(r, 300));
    await notify(a.orgId, a.viewer.user.id, "Live one");
    expect(await read("event: changed")).toBe(true);
    // The stream carries no content.
    expect(text).not.toContain("Live one");
    controller.abort();
  });
});

describe("simulator", () => {
  it("moves the company clock and refuses people without the permission", async () => {
    const state = expectStatus(
      await a.owner.browser.post(api("/simulator/clock"), { minutes: 90 }),
      200,
    ) as {
      clockOffsetMinutes: number;
    };
    expect(state.clockOffsetMinutes).toBe(90);
    expectStatus(await a.owner.browser.post(api("/simulator/clock"), { minutes: 0 }), 200);
    expect((await a.agent1.browser.get(api("/simulator/state"))).statusCode).toBe(403);
  });

  it("records a simulated customer message as a provider webhook", async () => {
    expectStatus(
      await a.owner.browser.post(api("/simulator/inbound"), {
        channel: "WHATSAPP",
        from: fakePhone(),
        text: "Hi",
      }),
      200,
    );
    const rows = await orgRows(
      a.orgId,
      "SELECT count(*)::int AS n FROM webhook_events WHERE status = 'RECEIVED'",
    );
    expect(rows[0]!.n).toBeGreaterThan(0);
  });
});

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, emitEvent } from "@eigen/db";
import { createTestDb, createTestOrganization, createUser } from "@eigen/db/testing";
import { hashToken } from "@eigen/shared/node";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { createHandlerRegistry } from "../src/handlers/index.ts";
import { processOutboxEvent } from "../src/outbox/process-event.ts";
import { testLogger, testNotifyDeps } from "./helpers.ts";

let db: Db;
beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

function fakeSender(fail = false) {
  const sent: EmailMessage[] = [];
  const sender: EmailSender = {
    async send(message) {
      if (fail) throw new Error("SMTP down");
      sent.push(message);
    },
  };
  return { sent, sender };
}

function deps(sender: EmailSender) {
  return {
    db,
    registry: createHandlerRegistry({
      email: { sender, appBaseUrl: "http://localhost:5173" },
      notify: testNotifyDeps(db, sender),
    }),
    logger: testLogger().logger,
    maxAttempts: 3,
  };
}

const tokenFrom = (message: EmailMessage) => {
  const m = /#token=([A-Za-z0-9_-]+)/.exec(message.text);
  if (!m) throw new Error("no link in email");
  return m[1]!;
};

async function unverifiedUser(locale: "en" | "hi" = "en") {
  const suffix = randomUUID().slice(0, 8);
  return createUser(db, {
    email: `new-${suffix}@example.com`,
    name: `New Person ${suffix}`,
    locale,
    verified: false,
  });
}

async function emitUserEvent(
  userId: string,
  type: "user.signed_up" | "user.password_reset_requested",
) {
  const id = await db.withContext({ actor: "system", userId }, (tx) =>
    emitEvent(tx, { type, userId, payload: { userId } }),
  );
  return id!;
}

describe("verification email", () => {
  it("sends one email with a single-use link whose hash is stored (24 h)", async () => {
    const user = await unverifiedUser("hi");
    const eventId = await emitUserEvent(user.id, "user.signed_up");
    const { sent, sender } = fakeSender();
    const ref = { eventId, userId: user.id };
    expect(await processOutboxEvent(deps(sender), ref)).toBe("processed");
    expect(await processOutboxEvent(deps(sender), ref)).toBe("skipped");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: user.email, template: "verify_email" });
    expect(sent[0]!.subject).toBe("अपना ईमेल पता पुष्टि करें");
    const token = tokenFrom(sent[0]!);
    const stored = await db.withUser(user.id, (tx) => tx.authToken.findMany());
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(hashToken(token));
    expect(stored[0]!.tokenHash).not.toContain(token);
    expect(stored[0]!.purpose).toBe("VERIFY_EMAIL");
    const hours = (stored[0]!.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
  });

  it("running the handler again for the same event sends nothing more", async () => {
    const user = await unverifiedUser();
    const eventId = await emitUserEvent(user.id, "user.signed_up");
    const { sent, sender } = fakeSender();
    const registry = deps(sender).registry;
    const [handler] = registry.handlersFor("user.signed_up");
    const event = {
      id: eventId,
      organizationId: null,
      userId: user.id,
      type: "user.signed_up",
      attempts: 0,
      createdAt: new Date(),
    };
    for (let i = 0; i < 2; i++) {
      await db.withContext({ actor: "system", userId: user.id }, (tx) =>
        handler!.handle({
          tx,
          event,
          payload: { userId: user.id } as never,
          logger: testLogger().logger,
        }),
      );
    }
    expect(sent).toHaveLength(1);
    expect(await db.withUser(user.id, (tx) => tx.message.count())).toBe(1);
  });

  it("when sending fails nothing is stored and the event is retried", async () => {
    const user = await unverifiedUser();
    const eventId = await emitUserEvent(user.id, "user.signed_up");
    const { sender } = fakeSender(true);
    expect(await processOutboxEvent(deps(sender), { eventId, userId: user.id })).toBe("retry");
    expect(await db.withUser(user.id, (tx) => tx.authToken.count())).toBe(0);
    expect(await db.withUser(user.id, (tx) => tx.message.count())).toBe(0);
  });

  it("an already verified person gets no verification email", async () => {
    const suffix = randomUUID().slice(0, 8);
    const user = await createUser(db, { email: `v-${suffix}@example.com`, name: "V" });
    const eventId = await emitUserEvent(user.id, "user.signed_up");
    const { sent, sender } = fakeSender();
    await processOutboxEvent(deps(sender), { eventId, userId: user.id });
    expect(sent).toHaveLength(0);
  });
});

describe("password reset email", () => {
  it("creates a 1-hour reset link", async () => {
    const user = await unverifiedUser();
    const eventId = await emitUserEvent(user.id, "user.password_reset_requested");
    const { sent, sender } = fakeSender();
    await processOutboxEvent(deps(sender), { eventId, userId: user.id });
    expect(sent[0]!.template).toBe("reset_password");
    expect(sent[0]!.text).toContain("http://localhost:5173/reset-password#token=");
    const [token] = await db.withUser(user.id, (tx) => tx.authToken.findMany());
    expect(token!.purpose).toBe("RESET_PASSWORD");
    expect(token!.tokenHash).toBe(hashToken(tokenFrom(sent[0]!)));
    const minutes = (token!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);
  });
});

describe("invitation email", () => {
  it("sends the link to the invitee and stores only its hash; resend replaces the link", async () => {
    const { organization, owner } = await createTestOrganization(db);
    const email = `invitee-${randomUUID().slice(0, 8)}@example.com`;
    const { invitationId, eventId } = await db.withOrg(organization.id, async (tx) => {
      const inv = await tx.invitation.create({
        data: {
          organizationId: organization.id,
          email,
          role: "AGENT",
          invitedByUserId: owner.id,
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
      });
      const id = await emitEvent(tx, {
        organizationId: organization.id,
        type: "member.invited",
        payload: { invitationId: inv.id, role: "AGENT" },
      });
      return { invitationId: inv.id, eventId: id! };
    });
    const { sent, sender } = fakeSender();
    await processOutboxEvent(deps(sender), { eventId, organizationId: organization.id });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(email);
    expect(sent[0]!.subject).toContain(organization.name);
    expect(sent[0]!.text).toContain("as Agent");
    const first = tokenFrom(sent[0]!);
    const inv = await db.withOrg(organization.id, (tx) =>
      tx.invitation.findUniqueOrThrow({ where: { id: invitationId } }),
    );
    expect(inv.tokenHash).toBe(hashToken(first));
    expect(inv.lastSentAt).toBeInstanceOf(Date);

    const resendId = await db.withOrg(organization.id, (tx) =>
      emitEvent(tx, {
        organizationId: organization.id,
        type: "member.invite_resent",
        payload: { invitationId },
      }),
    );
    await processOutboxEvent(deps(sender), {
      eventId: resendId!,
      organizationId: organization.id,
    });
    expect(sent).toHaveLength(2);
    const second = tokenFrom(sent[1]!);
    expect(second).not.toBe(first);
    const after = await db.withOrg(organization.id, (tx) =>
      tx.invitation.findUniqueOrThrow({ where: { id: invitationId } }),
    );
    expect(after.tokenHash).toBe(hashToken(second));
  });

  it("a revoked invitation gets no email", async () => {
    const { organization } = await createTestOrganization(db);
    const eventId = await db.withOrg(organization.id, async (tx) => {
      const inv = await tx.invitation.create({
        data: {
          organizationId: organization.id,
          email: `r-${randomUUID().slice(0, 8)}@example.com`,
          role: "VIEWER",
          expiresAt: new Date(Date.now() + 86_400_000),
          revokedAt: new Date(),
        },
      });
      return (await emitEvent(tx, {
        organizationId: organization.id,
        type: "member.invited",
        payload: { invitationId: inv.id, role: "VIEWER" },
      }))!;
    });
    const { sent, sender } = fakeSender();
    expect(
      await processOutboxEvent(deps(sender), { eventId, organizationId: organization.id }),
    ).toBe("processed");
    expect(sent).toHaveLength(0);
  });
});

describe("support access email", () => {
  it("tells every owner and administrator", async () => {
    const { organization, owner } = await createTestOrganization(db);
    const eventId = await db.withOrg(organization.id, async (tx) => {
      const grant = await tx.supportAccessGrant.create({
        data: {
          organizationId: organization.id,
          grantedByUserId: owner.id,
          expiresAt: new Date(Date.now() + 24 * 3_600_000),
        },
      });
      return (await emitEvent(tx, {
        organizationId: organization.id,
        type: "support_access.granted",
        payload: { grantId: grant.id, expiresAt: grant.expiresAt.toISOString() },
      }))!;
    });
    const { sent, sender } = fakeSender();
    await processOutboxEvent(deps(sender), { eventId, organizationId: organization.id });
    expect(sent.map((m) => m.to)).toEqual([owner.email]);
    expect(sent[0]!.template).toBe("support_access_granted");
  });
});

import { sendNotification, type TenantTx } from "@eigen/db";
import {
  describeUserAgent,
  type EventType,
  formatDateTime,
  isSupportedLocale,
  type Locale,
} from "@eigen/shared";
import { generateToken, hashToken } from "@eigen/shared/node";
import type { EmailSender } from "../email/sender.ts";
import { renderEmail, type TemplateVars } from "../email/render.ts";
import { type EmailTemplate, roleName } from "../email/templates.ts";
import { deliverInline } from "../notify/deliver.ts";
import type { EventHandler, OutboxEventInfo } from "./types.ts";

/**
 * Account email handlers. Each runs inside the event's transaction:
 *  1. skip if this email was already sent for this event (the hub's idempotency key is the
 *     event, template and recipient), which makes the handler idempotent;
 *  2. create any one-time link (only its hash is stored);
 *  3. send through the notification hub (recorded in the message log; the text of emails
 *     with a link is never stored). If sending fails, everything rolls back and the outbox
 *     retries later with a fresh link.
 * A crash between "sent" and "commit" can send the same email twice; that is accepted
 * (at-least-once), never zero times.
 */
export interface EmailDeps {
  sender: EmailSender;
  /** Web app address for links, e.g. http://localhost:5173 */
  appBaseUrl: string;
}

export const VERIFY_EMAIL_HOURS = 24;
export const RESET_PASSWORD_MINUTES = 60;

const asLocale = (value: string | null | undefined, fallback: Locale = "en"): Locale =>
  isSupportedLocale(value) ? value : fallback;

interface Delivery {
  tx: TenantTx;
  event: OutboxEventInfo;
  template: EmailTemplate;
  to: string;
  locale: Locale;
  organizationId: string | null;
  userId: string | null;
  /** Builds the variables (and link). Runs only if this email was not sent yet. */
  build: () => Promise<{ vars: TemplateVars & { name: string }; link?: string }>;
}

/** Emails with a one-time link: their text is never stored. */
const SECRET_TEMPLATES: ReadonlySet<EmailTemplate> = new Set([
  "verify_email",
  "reset_password",
  "invite",
]);

async function deliver(deps: EmailDeps, d: Delivery): Promise<boolean> {
  const to = d.to.toLowerCase();
  const idempotencyKey = `${d.event.id}:${d.template}:${to}`;
  const already = await d.tx.message.findFirst({
    where: { organizationId: d.organizationId, idempotencyKey },
    select: { id: true },
  });
  if (already) return false;
  const { vars, link } = await d.build();
  const rendered = renderEmail(d.template, d.locale, vars, link);
  // Through the notification hub (purpose ACCOUNT: no marketing consent needed), recorded in
  // the message log with its status; sent at once from the platform sender.
  const result = await sendNotification(d.tx, {
    organizationId: d.organizationId,
    recipient: d.userId ? { type: "USER", userId: d.userId } : { type: "EMAIL_ADDRESS", email: to },
    purpose: "ACCOUNT",
    content: { locale: d.locale, ...rendered },
    contentKey: d.template,
    idempotencyKey,
    hasSecret: SECRET_TEMPLATES.has(d.template),
  });
  return deliverInline({ platform: deps.sender }, d.tx, result, d.template);
}

const link = (deps: EmailDeps, path: string, token?: string) =>
  `${deps.appBaseUrl}${path}${token ? `#token=${encodeURIComponent(token)}` : ""}`;

/** Verification email, on sign-up and when the person asks for a new link. */
function verifyEmailHandler(
  deps: EmailDeps,
  eventType: "user.signed_up" | "user.verification_requested",
): EventHandler<typeof eventType> {
  return {
    name: `email.verify-email.${eventType}`,
    eventType,
    async handle({ tx, event, payload, logger }) {
      const user = await tx.user.findUnique({ where: { id: payload.userId } });
      if (!user || user.emailVerifiedAt) {
        logger.debug("no verification email needed");
        return;
      }
      await deliver(deps, {
        tx,
        event,
        template: "verify_email",
        to: user.email,
        locale: asLocale(user.locale),
        organizationId: null,
        userId: user.id,
        build: async () => {
          const token = generateToken();
          await tx.authToken.create({
            data: {
              userId: user.id,
              purpose: "VERIFY_EMAIL",
              tokenHash: hashToken(token),
              expiresAt: new Date(Date.now() + VERIFY_EMAIL_HOURS * 3_600_000),
            },
          });
          return { vars: { name: user.name }, link: link(deps, "/verify-email", token) };
        },
      });
    },
  };
}

function resetPasswordHandler(deps: EmailDeps): EventHandler<"user.password_reset_requested"> {
  return {
    name: "email.reset-password",
    eventType: "user.password_reset_requested",
    async handle({ tx, event, payload }) {
      const user = await tx.user.findUnique({ where: { id: payload.userId } });
      if (!user || user.status === "DISABLED") return;
      await deliver(deps, {
        tx,
        event,
        template: "reset_password",
        to: user.email,
        locale: asLocale(user.locale),
        organizationId: null,
        userId: user.id,
        build: async () => {
          const token = generateToken();
          await tx.authToken.create({
            data: {
              userId: user.id,
              purpose: "RESET_PASSWORD",
              tokenHash: hashToken(token),
              expiresAt: new Date(Date.now() + RESET_PASSWORD_MINUTES * 60_000),
            },
          });
          return { vars: { name: user.name }, link: link(deps, "/reset-password", token) };
        },
      });
    },
  };
}

/** Invitation email (first send and "resend"). Each send makes a new link; older links stop working. */
function inviteHandler(
  deps: EmailDeps,
  eventType: "member.invited" | "member.invite_resent",
): EventHandler<typeof eventType> {
  return {
    name: `email.invite.${eventType}`,
    eventType,
    async handle({ tx, event, payload, logger }) {
      const invitation = await tx.invitation.findUnique({
        where: { id: payload.invitationId },
        include: { organization: true },
      });
      if (
        !invitation ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= new Date()
      ) {
        logger.debug("invitation no longer open; no email");
        return;
      }
      const org = invitation.organization;
      const inviter = invitation.invitedByUserId
        ? await tx.user.findUnique({ where: { id: invitation.invitedByUserId } })
        : null;
      const locale = asLocale(org.defaultLocale);
      await deliver(deps, {
        tx,
        event,
        template: "invite",
        to: invitation.email,
        locale,
        organizationId: org.id,
        userId: null,
        build: async () => {
          const token = generateToken();
          await tx.invitation.update({
            where: { id: invitation.id },
            data: { tokenHash: hashToken(token), lastSentAt: new Date() },
          });
          return {
            vars: {
              name: invitation.email,
              inviter: inviter?.name ?? org.name,
              company: org.name,
              role: roleName(invitation.role, locale),
              expires: formatDateTime(invitation.expiresAt, { locale }),
            },
            link: link(deps, "/invite", token),
          };
        },
      });
    },
  };
}

function newDeviceHandler(deps: EmailDeps): EventHandler<"auth.login_succeeded"> {
  return {
    name: "email.new-device-login",
    eventType: "auth.login_succeeded",
    async handle({ tx, event, payload }) {
      if (!payload.newDevice) return;
      const user = await tx.user.findUnique({ where: { id: payload.userId } });
      if (!user) return;
      const session = await tx.session.findUnique({ where: { id: payload.sessionId } });
      const locale = asLocale(user.locale);
      await deliver(deps, {
        tx,
        event,
        template: "new_device_login",
        to: user.email,
        locale,
        organizationId: null,
        userId: user.id,
        build: async () => ({
          vars: {
            name: user.name,
            time: formatDateTime(session?.createdAt ?? event.createdAt, { locale }),
            device: describeUserAgent(session?.userAgent),
          },
          link: link(deps, "/account/sessions"),
        }),
      });
    },
  };
}

function ownershipHandler(deps: EmailDeps): EventHandler<"ownership.transferred"> {
  return {
    name: "email.ownership-transferred",
    eventType: "ownership.transferred",
    async handle({ tx, event, payload }) {
      if (!event.organizationId) return;
      const org = await tx.organization.findUnique({ where: { id: event.organizationId } });
      const users = await tx.user.findMany({
        where: { id: { in: [payload.fromUserId, payload.toUserId] } },
      });
      const from = users.find((u) => u.id === payload.fromUserId);
      const to = users.find((u) => u.id === payload.toUserId);
      if (!org || !from || !to) return;
      for (const recipient of [to, from]) {
        const locale = asLocale(recipient.locale);
        await deliver(deps, {
          tx,
          event,
          template: "ownership_transferred",
          to: recipient.email,
          locale,
          organizationId: org.id,
          userId: recipient.id,
          build: async () => ({
            vars: {
              name: recipient.name,
              company: org.name,
              from: from.name,
              to: to.name,
              time: formatDateTime(event.createdAt, { locale }),
            },
            link: link(deps, "/"),
          }),
        });
      }
    },
  };
}

/** Tells every owner and administrator that support access was granted. */
function supportAccessHandler(deps: EmailDeps): EventHandler<"support_access.granted"> {
  return {
    name: "email.support-access-granted",
    eventType: "support_access.granted",
    async handle({ tx, event, payload }) {
      if (!event.organizationId) return;
      const grant = await tx.supportAccessGrant.findUnique({
        where: { id: payload.grantId },
        include: { organization: true },
      });
      if (!grant || grant.revokedAt) return;
      const granter = await tx.user.findUnique({ where: { id: grant.grantedByUserId } });
      const admins = await tx.membership.findMany({
        where: { role: { in: ["OWNER", "ADMIN"] }, status: "ACTIVE" },
        include: { user: true },
      });
      for (const { user } of admins) {
        const locale = asLocale(user.locale);
        await deliver(deps, {
          tx,
          event,
          template: "support_access_granted",
          to: user.email,
          locale,
          organizationId: grant.organizationId,
          userId: user.id,
          build: async () => ({
            vars: {
              name: user.name,
              company: grant.organization.name,
              granter: granter?.name ?? grant.organization.name,
              expires: formatDateTime(grant.expiresAt, { locale }),
            },
            link: link(deps, "/settings/security"),
          }),
        });
      }
    },
  };
}

export function createEmailHandlers(deps: EmailDeps): Array<EventHandler<EventType>> {
  return [
    verifyEmailHandler(deps, "user.signed_up"),
    verifyEmailHandler(deps, "user.verification_requested"),
    resetPasswordHandler(deps),
    inviteHandler(deps, "member.invited"),
    inviteHandler(deps, "member.invite_resent"),
    newDeviceHandler(deps),
    ownershipHandler(deps),
    supportAccessHandler(deps),
  ] as unknown as Array<EventHandler<EventType>>;
}

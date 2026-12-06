import { describe, expect, it } from "vitest";
import { testApp } from "./helpers.ts";

/**
 * Every API route MUST have an explicit permission check (`requireMember(req, "perm")`),
 * or be a documented platform-admin, user-account, internal-service, dev-only, or public route
 * with a reason. Any new route without one fails this test.
 */
const EXPLICIT_PUBLIC_ROUTES: Record<string, string> = {
  "GET /api/v1/health": "liveness probe",
  "GET /api/v1/ready": "readiness probe",
  "GET /api/v1/auth/csrf": "issues CSRF double-submit cookie",
  "GET /api/v1/auth/providers": "lists enabled auth providers (demo flag)",
  "GET /api/v1/auth/session": "returns current session or null",
  "POST /api/v1/auth/logout": "clears session cookie (idempotent even when signed out)",
  "POST /api/v1/auth/signup": "public account registration",
  "POST /api/v1/auth/verify-email": "one-time email verification token",
  "POST /api/v1/auth/resend-verification": "resend verification email (rate-limited)",
  "POST /api/v1/auth/login": "password sign-in (rate-limited + lockouts)",
  "POST /api/v1/auth/two-step": "second step of sign-in (pending session cookie)",
  "POST /api/v1/auth/forgot-password": "password reset request (rate-limited)",
  "POST /api/v1/auth/reset-password": "one-time password reset token",
  "POST /api/v1/auth/demo-login": "dev-only demo login (refused in production)",
  "POST /api/v1/invitations/preview": "invitation preview by one-time token",
  "POST /api/v1/invitations/accept-new": "accept invitation and create new account via token",
  "POST /api/v1/public/leads":
    "public website lead form (site key + origin + honeypot + rate limit)",
  "GET /api/v1/public/webhooks/:kind/:connectionId": "WhatsApp webhook challenge verification",
  "POST /api/v1/public/webhooks/:kind/:connectionId": "signed provider webhook (HMAC verified)",
  "GET /api/v1/public/unsubscribe": "signed one-click unsubscribe token",
  "POST /api/v1/public/unsubscribe": "signed one-click unsubscribe confirmation",
  "GET /api/v1/public/widget.js": "embeddable chat widget script",
  "GET /api/v1/public/advisor/config": "widget config by site key + allowed origin",
  "POST /api/v1/public/advisor/session": "start public widget chat session",
  "GET /api/v1/public/advisor/messages": "list messages in signed widget session",
  "POST /api/v1/public/advisor/messages": "send message in signed widget session",
  "POST /api/v1/public/advisor/uploads": "upload attachment in signed widget session",
  "POST /api/v1/public/advisor/offline": "offline enquiry in signed widget session",
  "GET /api/v1/public/advisor/media": "fetch attachment in signed widget session",
  "POST /api/v1/public/voice/webhooks/livekit": "signed LiveKit webhook",
  "POST /api/v1/public/voice/webhooks/plivo": "signed Plivo webhook",
  "POST /api/v1/public/voice/webhooks/plivo/answer": "signed Plivo answer callback",
  "POST /api/v1/public/billing/webhooks/razorpay": "signed Razorpay webhook (HMAC verified)",
  "GET /api/v1/public/billing/pay/:linkId": "local FAKE payment page (refused in production)",
  "POST /api/v1/public/billing/pay/:linkId": "local FAKE payment submit (refused in production)",
  "GET /api/v1/support/incident": "active incident banner (returns active status)",
};

const EXPLICIT_USER_ONLY_ROUTES = new Set([
  "GET /api/v1/auth/me",
  "POST /api/v1/auth/switch-organization",
  "POST /api/v1/invitations/accept",
  "GET /api/v1/organizations",
  "POST /api/v1/organizations",
  "GET /api/v1/account",
  "PATCH /api/v1/account/profile",
  "POST /api/v1/account/password",
  "GET /api/v1/account/sessions",
  "DELETE /api/v1/account/sessions/:id",
  "POST /api/v1/account/sessions/revoke-others",
  "POST /api/v1/account/two-step/setup",
  "POST /api/v1/account/two-step/enable",
  "POST /api/v1/account/two-step/disable",
  "POST /api/v1/account/two-step/recovery-codes",
  "POST /api/v1/account/active-organization",
  "GET /api/v1/help/articles/:slug",
]);

const EXPLICIT_MEMBER_SELF_ROUTES: Record<string, string> = {
  "GET /api/v1/notifications": "member's own in-app bell notifications (RLS scoped to user)",
  "GET /api/v1/notifications/stream": "member's own SSE notification stream",
  "POST /api/v1/notifications/:id/read": "mark member's own notification read",
  "POST /api/v1/notifications/read-all": "mark all member's own notifications read",
  "GET /api/v1/notifications/preferences": "member's own notification preferences",
  "PUT /api/v1/notifications/preferences": "update member's own notification preferences",
  "GET /api/v1/billing/status": "billing banner status for any signed-in member",
  "GET /api/v1/help/articles": "help articles search for any signed-in member",
  "POST /api/v1/help/articles/:id/feedback": "help article feedback for any signed-in member",
  "GET /api/v1/support/presence": "support business-hours presence for any signed-in member",
  "POST /api/v1/support/assistant":
    "Help assistant for any signed-in member (diagnostics check role inside)",
  "GET /api/v1/account/weekly-report": "member's own weekly report preference",
  "PUT /api/v1/account/weekly-report": "update member's own weekly report preference",
};

describe("permission sweep", () => {
  it("every API route has an explicit permission check or documented public/user/internal marker", async () => {
    const routes: Array<{ method: string; url: string; handlerSource: string }> = [];
    const { app } = await testApp({
      onRoute: (r) => routes.push(r),
    });
    await app.close();

    expect(routes.length).toBeGreaterThan(50);

    const violations: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.url}`;
      const src = r.handlerSource;

      if (key in EXPLICIT_PUBLIC_ROUTES) continue;
      if (r.url.startsWith("/api/docs")) continue; // dev-only OpenAPI docs (disabled in prod)
      if (r.url.startsWith("/api/v1/dev/")) continue; // dev simulator routes (not registered in prod)

      if (r.url.startsWith("/api/v1/platform/")) {
        if (!/requirePlatformAdmin|requireStaff/.test(src)) {
          violations.push(`${key}: platform route missing requirePlatformAdmin/requireStaff`);
        }
        continue;
      }

      if (r.url.startsWith("/api/v1/internal/")) {
        if (
          !/\b(service|call|callAuth|requireService|requireVoiceService|requireAdvisorService|timingSafeEqual)\s*\(\s*req/.test(
            src,
          ) &&
          !/x-advisor-service-token|x-voice-service-token/.test(src)
        ) {
          violations.push(`${key}: internal route missing service token check`);
        }
        continue;
      }

      if (EXPLICIT_USER_ONLY_ROUTES.has(key)) {
        if (!/requireUser/.test(src)) {
          violations.push(`${key}: user route missing requireUser`);
        }
        continue;
      }

      if (key in EXPLICIT_MEMBER_SELF_ROUTES) {
        if (!/requireMember/.test(src)) {
          violations.push(`${key}: member-self route missing requireMember`);
        }
        continue;
      }

      // Every other route MUST call requireMember(req, "<permission>") or helper with permission!
      const hasNamedPerm =
        /requireMember\)?\s*\(\s*(?:req|request)\s*,\s*["'][a-z0-9_.]+["']\s*\)/.test(src) ||
        /requireMember\)?\s*\(\s*(?:req|request)\s*,/.test(src) ||
        /hasPermission\)?\s*\(/.test(src) ||
        /requireStaff\)?\s*\(/.test(src);
      if (!hasNamedPerm) {
        violations.push(`${key}: missing explicit permission in requireMember(req, "...")`);
      }
    }

    expect(violations).toEqual([]);
  });
});

import { z } from "zod";
import {
  CONVERSATION_STATUSES,
  MESSAGE_CHANNELS,
  NOTIFICATION_KINDS,
  TEMPLATE_APPROVAL_STATUSES,
} from "./notify/channels.ts";
import { MEMBERSHIP_ROLES } from "./roles.ts";

/**
 * Catalogue of domain events (rule 2: every change is announced).
 * Each event type has a Zod schema for its payload. Writers validate before
 * saving the outbox row; handlers validate again before acting.
 *
 * Payloads carry ids, not personal data: handlers look details up when they run.
 *
 * Scope:
 *  - "organization" events belong to one company (organization_id set).
 *  - "user" events belong to one person and no company (login, password, two-step).
 */
const id = z.uuid();
const ADVISOR_EVENT_CHANNELS = ["WHATSAPP", "WEB_CHAT", "PLAYGROUND", "VOICE"] as const;
const role = z.enum(MEMBERSHIP_ROLES);
/** Paise as a string (JSON has no 64-bit integers). */
const paise = z.string().regex(/^\d+$/);

export const EVENT_DEFINITIONS = {
  // --- people (user scope) ---
  "user.signed_up": { scope: "user", payload: z.object({ userId: id }) },
  "user.verification_requested": { scope: "user", payload: z.object({ userId: id }) },
  "user.email_verified": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_reset_requested": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_reset": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_changed": { scope: "user", payload: z.object({ userId: id }) },
  "auth.login_succeeded": {
    scope: "user",
    payload: z.object({ userId: id, sessionId: id, newDevice: z.boolean() }),
  },
  "auth.login_failed": {
    scope: "user",
    payload: z.object({
      userId: id,
      reason: z.enum([
        "BAD_PASSWORD",
        "LOCKED",
        "DISABLED",
        "BAD_TWO_STEP_CODE",
        "GOOGLE_ACCOUNT_MISMATCH",
      ]),
    }),
  },
  /** First Google sign-in of an existing account: the account is now tied to that Google id. */
  "auth.google_linked": { scope: "user", payload: z.object({ userId: id }) },
  "auth.locked": { scope: "user", payload: z.object({ userId: id, until: z.iso.datetime() }) },
  "session.revoked": {
    scope: "user",
    payload: z.object({
      userId: id,
      sessionId: id.nullable(),
      scope: z.enum(["ONE", "OTHERS", "ALL"]),
      reason: z.enum(["USER", "PASSWORD_RESET", "PASSWORD_CHANGED", "LOGOUT"]),
    }),
  },
  "mfa.enabled": { scope: "user", payload: z.object({ userId: id }) },
  "mfa.disabled": { scope: "user", payload: z.object({ userId: id }) },

  // --- companies (organization scope) ---
  "organization.created": {
    scope: "organization",
    payload: z.object({
      organizationId: id,
      name: z.string().min(1),
      slug: z.string().min(1),
      createdByUserId: id.nullable(),
    }),
  },
  "organization.updated": {
    scope: "organization",
    payload: z.object({ organizationId: id, changedFields: z.array(z.string()) }),
  },
  "organization.suspended": {
    scope: "organization",
    payload: z.object({ organizationId: id, reason: z.string().max(500).nullable() }),
  },
  "organization.reactivated": { scope: "organization", payload: z.object({ organizationId: id }) },
  "member.invited": { scope: "organization", payload: z.object({ invitationId: id, role }) },
  "member.invite_resent": { scope: "organization", payload: z.object({ invitationId: id }) },
  "member.invite_revoked": { scope: "organization", payload: z.object({ invitationId: id }) },
  "member.joined": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id, role, invitationId: id.nullable() }),
  },
  "member.role_changed": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id, fromRole: role, toRole: role }),
  },
  "member.deactivated": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id }),
  },
  "member.reactivated": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id }),
  },
  "member.removed": { scope: "organization", payload: z.object({ membershipId: id, userId: id }) },
  "ownership.transferred": {
    scope: "organization",
    payload: z.object({ fromUserId: id, toUserId: id }),
  },
  "support_access.granted": {
    scope: "organization",
    payload: z.object({ grantId: id, expiresAt: z.iso.datetime() }),
  },
  "support_access.revoked": { scope: "organization", payload: z.object({ grantId: id }) },
  "privacy.request_created": {
    scope: "organization",
    payload: z.object({ requestId: id, type: z.enum(["EXPORT", "DELETION"]) }),
  },
  "privacy.deletion_cancelled": {
    scope: "organization",
    payload: z.object({ requestId: id }),
  },
  "privacy.export_ready": {
    scope: "organization",
    payload: z.object({ requestId: id, expiresAt: z.iso.datetime() }),
  },
  "privacy.export_downloaded": {
    scope: "organization",
    payload: z.object({ requestId: id }),
  },
  "privacy.deletion_completed": {
    scope: "organization",
    payload: z.object({ requestId: id }),
  },
  "privacy.principal_exported": {
    scope: "organization",
    payload: z.object({ requestId: id, contactId: id }),
  },
  "privacy.principal_corrected": {
    scope: "organization",
    payload: z.object({ requestId: id, contactId: id, changedFields: z.array(z.string()) }),
  },
  "privacy.principal_erased": {
    scope: "organization",
    payload: z.object({ requestId: id, contactId: id, status: z.string() }),
  },

  // --- CRM (Prompt 3). Payloads carry ids and codes only, never names or phone numbers. ---
  "team.created": { scope: "organization", payload: z.object({ teamId: id }) },
  "team.updated": {
    scope: "organization",
    payload: z.object({ teamId: id, memberUserIds: z.array(id) }),
  },
  "team.deleted": { scope: "organization", payload: z.object({ teamId: id }) },
  "member.scope_changed": {
    scope: "organization",
    payload: z.object({
      membershipId: id,
      managerScope: z.enum(["COMPANY", "TEAMS"]),
      channelPartnerFirmId: id.nullable(),
    }),
  },
  "crm_settings.updated": {
    scope: "organization",
    payload: z.object({ changedFields: z.array(z.string()) }),
  },
  "pipeline.updated": { scope: "organization", payload: z.object({ stageIds: z.array(id) }) },
  "assignment_rule.saved": { scope: "organization", payload: z.object({ ruleId: id }) },
  "assignment_rule.deleted": { scope: "organization", payload: z.object({ ruleId: id }) },
  "project.created": { scope: "organization", payload: z.object({ projectId: id }) },
  "project.updated": {
    scope: "organization",
    payload: z.object({ projectId: id, changedFields: z.array(z.string()) }),
  },
  "tower.saved": { scope: "organization", payload: z.object({ towerId: id, projectId: id }) },
  "unit.created": { scope: "organization", payload: z.object({ unitId: id, projectId: id }) },
  "units.imported": {
    scope: "organization",
    payload: z.object({ projectId: id, count: z.number().int(), importJobId: id.nullable() }),
  },
  "unit.updated": {
    scope: "organization",
    payload: z.object({ unitId: id, changedFields: z.array(z.string()) }),
  },
  "unit.status_changed": {
    scope: "organization",
    payload: z.object({
      unitId: id,
      from: z.string(),
      to: z.string(),
      reason: z.enum([
        "MANUAL",
        "HOLD",
        "HOLD_RELEASED",
        "HOLD_EXPIRED",
        "BOOKING",
        "CANCELLATION",
      ]),
    }),
  },
  "unit.price_overridden": {
    scope: "organization",
    payload: z.object({ unitId: id, priceMinor: z.string().nullable() }),
  },
  "price_list.created": {
    scope: "organization",
    payload: z.object({ priceListId: id, projectId: id, version: z.number().int() }),
  },
  "payment_plan.saved": {
    scope: "organization",
    payload: z.object({ paymentPlanId: id, projectId: id }),
  },
  "media.uploaded": {
    scope: "organization",
    payload: z.object({ fileId: id, entityType: z.string(), entityId: id }),
  },
  "listing.created": { scope: "organization", payload: z.object({ listingId: id }) },
  "listing.updated": {
    scope: "organization",
    payload: z.object({ listingId: id, changedFields: z.array(z.string()) }),
  },
  "contact.created": {
    scope: "organization",
    payload: z.object({ contactId: id, source: z.string() }),
  },
  "contact.updated": {
    scope: "organization",
    payload: z.object({ contactId: id, changedFields: z.array(z.string()) }),
  },
  "contact.assigned": {
    scope: "organization",
    payload: z.object({ contactId: id, fromUserId: id.nullable(), toUserId: id.nullable() }),
  },
  "contact.merged": {
    scope: "organization",
    payload: z.object({ keptContactId: id, mergedContactId: id }),
  },
  "contact.shared": {
    scope: "organization",
    payload: z.object({ entityType: z.string(), entityId: id, userId: id }),
  },
  "consent.granted": {
    scope: "organization",
    payload: z.object({ consentId: id, contactId: id, channel: z.string(), purpose: z.string() }),
  },
  "consent.withdrawn": {
    scope: "organization",
    payload: z.object({ consentId: id, contactId: id, channel: z.string(), purpose: z.string() }),
  },
  "contact.opted_out": { scope: "organization", payload: z.object({ contactId: id }) },
  "suppression.added": {
    scope: "organization",
    payload: z.object({ suppressionId: id, kind: z.enum(["PHONE", "EMAIL"]) }),
  },
  "suppression.lifted": { scope: "organization", payload: z.object({ suppressionId: id }) },
  "enquiry.created": {
    scope: "organization",
    payload: z.object({ enquiryId: id, contactId: id }),
  },
  "enquiry.updated": {
    scope: "organization",
    payload: z.object({ enquiryId: id, changedFields: z.array(z.string()) }),
  },
  "enquiry.requirement_changed": {
    scope: "organization",
    payload: z.object({
      enquiryId: id,
      version: z.number().int(),
      source: z.enum(["USER", "AI_ADVISOR", "IMPORT", "AUTOMATION"]),
      changedFields: z.array(z.string()),
    }),
  },
  "enquiry.suggestion_created": {
    scope: "organization",
    payload: z.object({ enquiryId: id, suggestionId: id, field: z.string() }),
  },
  "enquiry.suggestion_resolved": {
    scope: "organization",
    payload: z.object({ enquiryId: id, suggestionId: id, accepted: z.boolean() }),
  },
  "enquiry.assigned": {
    scope: "organization",
    payload: z.object({ enquiryId: id, fromUserId: id.nullable(), toUserId: id.nullable() }),
  },
  "deal.created": { scope: "organization", payload: z.object({ dealId: id, stageId: id }) },
  "deal.updated": {
    scope: "organization",
    payload: z.object({ dealId: id, changedFields: z.array(z.string()) }),
  },
  "deal.stage_changed": {
    scope: "organization",
    payload: z.object({ dealId: id, fromStageId: id, toStageId: id }),
  },
  "deal.assigned": {
    scope: "organization",
    payload: z.object({ dealId: id, fromUserId: id.nullable(), toUserId: id.nullable() }),
  },
  "site_visit.scheduled": {
    scope: "organization",
    payload: z.object({ siteVisitId: id, scheduledAt: z.iso.datetime() }),
  },
  "site_visit.rescheduled": {
    scope: "organization",
    payload: z.object({ siteVisitId: id, scheduledAt: z.iso.datetime() }),
  },
  "site_visit.completed": {
    scope: "organization",
    payload: z.object({ siteVisitId: id, status: z.enum(["DONE", "NO_SHOW", "CANCELLED"]) }),
  },
  "site_visit.reminder_due": { scope: "organization", payload: z.object({ siteVisitId: id }) },
  "task.created": { scope: "organization", payload: z.object({ taskId: id }) },
  /** The advisor booked a call from the team at the buyer's time (ADR 0078). */
  "callback.requested": {
    scope: "organization",
    payload: z.object({
      contactId: id,
      at: z.iso.datetime({ offset: true }),
      summary: z.string().max(1000),
      callerWords: z.string().max(200).nullable(),
    }),
  },
  /** The buyer asked on a call for options on WhatsApp: a task for the team (owner, 16 Dec). */
  "options.requested": {
    scope: "organization",
    payload: z.object({
      contactId: id,
      summary: z.string().max(1000),
      callerWords: z.string().max(200).nullable(),
    }),
  },
  "task.completed": { scope: "organization", payload: z.object({ taskId: id }) },
  "activity.logged": {
    scope: "organization",
    payload: z.object({ activityId: id, type: z.string() }),
  },
  "hold.created": {
    scope: "organization",
    payload: z.object({
      holdId: id,
      unitId: id,
      dealId: id.nullable(),
      expiresAt: z.iso.datetime(),
    }),
  },
  "hold.released": { scope: "organization", payload: z.object({ holdId: id, unitId: id }) },
  "hold.expired": { scope: "organization", payload: z.object({ holdId: id, unitId: id }) },
  "booking.created": {
    scope: "organization",
    payload: z.object({ bookingId: id, unitId: id, dealId: id, reference: z.string() }),
  },
  "booking.cancelled": {
    scope: "organization",
    payload: z.object({ bookingId: id, unitId: id, unitStatusAfter: z.string() }),
  },
  "partner_firm.created": { scope: "organization", payload: z.object({ firmId: id }) },
  "partner_firm.updated": {
    scope: "organization",
    payload: z.object({ firmId: id, changedFields: z.array(z.string()) }),
  },
  "lead.registered": {
    scope: "organization",
    payload: z.object({ registrationId: id, firmId: id, contactId: id, projectId: id.nullable() }),
  },
  "lead.registration_rejected": {
    scope: "organization",
    payload: z.object({ firmId: id, reason: z.literal("PROTECTED") }),
  },
  "attribution.recorded": {
    scope: "organization",
    payload: z.object({ evidenceId: id, dealId: id, firmId: id, kind: z.string() }),
  },
  "lead.captured": {
    scope: "organization",
    payload: z.object({
      contactId: id,
      enquiryId: id,
      siteKeyId: id,
      newContact: z.boolean(),
      assignedUserId: id.nullable(),
    }),
  },
  "lead_capture_key.created": { scope: "organization", payload: z.object({ siteKeyId: id }) },
  "lead_capture_key.revoked": { scope: "organization", payload: z.object({ siteKeyId: id }) },
  "import.confirmed": {
    scope: "organization",
    payload: z.object({ importJobId: id, kind: z.enum(["CONTACTS", "ENQUIRIES", "UNITS"]) }),
  },
  "import.completed": {
    scope: "organization",
    payload: z.object({
      importJobId: id,
      created: z.number().int(),
      updated: z.number().int(),
      skipped: z.number().int(),
      failed: z.number().int(),
    }),
  },
  "export.created": {
    scope: "organization",
    payload: z.object({ entity: z.string(), rows: z.number().int(), fullPhones: z.boolean() }),
  },

  // --- notification hub (Prompt 4) ---
  "message.queued": { scope: "organization", payload: z.object({ messageId: id }) },
  "message.blocked": {
    scope: "organization",
    payload: z.object({ messageId: id, reasons: z.array(z.string()) }),
  },
  "message.sent": {
    scope: "organization",
    payload: z.object({ messageId: id, channel: z.enum(MESSAGE_CHANNELS) }),
  },
  "message.failed": {
    scope: "organization",
    payload: z.object({ messageId: id, channel: z.enum(MESSAGE_CHANNELS), reason: z.string() }),
  },
  "message.received": {
    scope: "organization",
    payload: z.object({
      messageId: id,
      contactId: id,
      conversationId: id,
      channel: z.enum(MESSAGE_CHANNELS),
      newContact: z.boolean(),
    }),
  },
  "usage.message_sent": {
    scope: "organization",
    payload: z.object({
      messageId: id,
      channel: z.enum(MESSAGE_CHANNELS),
      costMinor: z.string().regex(/^\d+$/),
      currency: z.string().length(3),
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }),
  },
  "webhook.received": { scope: "organization", payload: z.object({ webhookEventId: id }) },
  "template.created": { scope: "organization", payload: z.object({ templateId: id }) },
  "template.version_created": {
    scope: "organization",
    payload: z.object({ templateId: id, templateVersionId: id }),
  },
  "template.submitted": { scope: "organization", payload: z.object({ templateVersionId: id }) },
  "template.status_changed": {
    scope: "organization",
    payload: z.object({ templateVersionId: id, status: z.enum(TEMPLATE_APPROVAL_STATUSES) }),
  },
  "connection.created": {
    scope: "organization",
    payload: z.object({ connectionId: id, channel: z.enum(MESSAGE_CHANNELS) }),
  },
  "connection.updated": { scope: "organization", payload: z.object({ connectionId: id }) },
  "connection.disconnected": { scope: "organization", payload: z.object({ connectionId: id }) },
  "connection.circuit_opened": {
    scope: "organization",
    payload: z.object({ connectionId: id, pausedUntil: z.iso.datetime() }),
  },
  "conversation.assigned": {
    scope: "organization",
    payload: z.object({ conversationId: id, assignedUserId: id.nullable() }),
  },
  "conversation.status_changed": {
    scope: "organization",
    payload: z.object({ conversationId: id, status: z.enum(CONVERSATION_STATUSES) }),
  },
  "notification.created": {
    scope: "organization",
    payload: z.object({ notificationId: id, userId: id, kind: z.enum(NOTIFICATION_KINDS) }),
  },
  "messaging_settings.updated": { scope: "organization", payload: z.object({}) },

  // AI advisor (Prompt 5).
  "advisor.session_started": {
    scope: "organization",
    payload: z.object({ sessionId: id, channel: z.enum(ADVISOR_EVENT_CHANNELS) }),
  },
  "advisor.turn_completed": {
    scope: "organization",
    payload: z.object({
      sessionId: id,
      turnId: id,
      outcome: z.enum(["REPLIED", "DRAFTED", "SILENT", "HANDED_OVER", "FALLBACK", "LIMITED"]),
      grounding: z.enum(["NOT_NEEDED", "PASSED", "PASSED_ON_RETRY", "FAILED"]),
    }),
  },
  "advisor.handover": {
    scope: "organization",
    payload: z.object({ sessionId: id, toUserId: id.nullable(), reason: z.string().max(40) }),
  },
  "advisor.handed_back": {
    scope: "organization",
    payload: z.object({ sessionId: id, byUserId: id }),
  },
  "advisor.draft_reviewed": {
    scope: "organization",
    payload: z.object({
      sessionId: id,
      messageId: id,
      decision: z.enum(["APPROVED", "EDITED", "REJECTED"]),
    }),
  },
  "advisor.feedback_given": {
    scope: "organization",
    payload: z.object({ messageId: id, feedback: z.enum(["UP", "DOWN"]) }),
  },
  "advisor.settings_updated": { scope: "organization", payload: z.object({}) },
  "advisor.budget_alert": {
    scope: "organization",
    payload: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), level: z.enum(["80", "100"]) }),
  },

  // Voice advisor (Prompt 6).
  "call.requested": {
    scope: "organization",
    payload: z.object({ callId: id, requestedByUserId: id.nullable() }),
  },
  "call.started": {
    scope: "organization",
    payload: z.object({ callId: id, direction: z.enum(["INBOUND", "OUTBOUND", "BROWSER"]) }),
  },
  "call.ended": {
    scope: "organization",
    payload: z.object({ callId: id, status: z.string().max(20) }),
  },
  "call.after_call_done": {
    scope: "organization",
    payload: z.object({ callId: id, outcome: z.string().max(30) }),
  },
  "call.recording_deleted": { scope: "organization", payload: z.object({ callId: id }) },
  "call.webhook_received": {
    scope: "organization",
    payload: z.object({ webhookId: id, source: z.enum(["PLIVO", "LIVEKIT"]) }),
  },
  "voice.settings_updated": { scope: "organization", payload: z.object({}) },
  "voice.number_changed": {
    scope: "organization",
    payload: z.object({ phoneNumberId: id, change: z.enum(["ADDED", "UPDATED", "REMOVED"]) }),
  },
  "usage.recorded": {
    scope: "organization",
    payload: z.object({
      kind: z.enum(["VOICE_MINUTES", "CAMPAIGN_CONTACTS", "JOURNEY_STEPS", "DOCUMENT_PAGES"]),
      sourceId: id,
      quantity: z.number().int().nonnegative(),
      costMinor: z.string().regex(/^\d+$/),
    }),
  },
  "usage.ai_turn": {
    scope: "organization",
    payload: z.object({
      turnId: id,
      model: z.string().max(80),
      inputTokens: z.number().int().min(0),
      outputTokens: z.number().int().min(0),
      costMinor: z.string().regex(/^\d+$/),
      currency: z.string().length(3),
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }),
  },
  "knowledge.source_created": {
    scope: "organization",
    payload: z.object({ sourceId: id, kind: z.enum(["FAQ", "FILE", "PROJECT"]) }),
  },
  "knowledge.source_updated": { scope: "organization", payload: z.object({ sourceId: id }) },
  "knowledge.source_deleted": { scope: "organization", payload: z.object({ sourceId: id }) },
  "knowledge.source_indexed": {
    scope: "organization",
    payload: z.object({ sourceId: id, status: z.enum(["INDEXED", "FAILED"]) }),
  },
  "visit_slots.updated": { scope: "organization", payload: z.object({ projectId: id }) },
  // --- campaigns and follow-up journeys (Prompt 7) ---
  "audience.created": { scope: "organization", payload: z.object({ audienceId: id }) },
  "audience.updated": { scope: "organization", payload: z.object({ audienceId: id }) },
  "campaign.created": { scope: "organization", payload: z.object({ campaignId: id }) },
  "campaign.updated": { scope: "organization", payload: z.object({ campaignId: id }) },
  "campaign.submitted": { scope: "organization", payload: z.object({ campaignId: id }) },
  "campaign.approved": {
    scope: "organization",
    payload: z.object({ campaignId: id, approvedByUserId: id }),
  },
  "campaign.launched": {
    scope: "organization",
    payload: z.object({ campaignId: id, enrolled: z.number().int().nonnegative() }),
  },
  "campaign.paused": {
    scope: "organization",
    payload: z.object({ campaignId: id, reason: z.string().max(60) }),
  },
  "campaign.resumed": { scope: "organization", payload: z.object({ campaignId: id }) },
  "campaign.stopped": {
    scope: "organization",
    payload: z.object({ campaignId: id, cancelled: z.number().int().nonnegative() }),
  },
  "campaign.completed": { scope: "organization", payload: z.object({ campaignId: id }) },
  "campaign.speed_changed": {
    scope: "organization",
    payload: z.object({ campaignId: id, perMinute: z.number().int().positive() }),
  },
  "campaign.test_sent": {
    scope: "organization",
    payload: z.object({ campaignId: id, messageIds: z.array(id) }),
  },
  "campaign.results_exported": { scope: "organization", payload: z.object({ campaignId: id }) },
  "journey.created": { scope: "organization", payload: z.object({ journeyId: id }) },
  "journey.version_created": {
    scope: "organization",
    payload: z.object({ journeyId: id, versionId: id, version: z.number().int().positive() }),
  },
  "journey.status_changed": {
    scope: "organization",
    payload: z.object({
      journeyId: id,
      status: z.enum(["ON", "OFF"]),
      reason: z.string().nullable(),
    }),
  },
  "journey.enrolled": {
    scope: "organization",
    payload: z.object({ journeyId: id, enrollmentId: id, contactId: id }),
  },
  "journey.exited": {
    scope: "organization",
    payload: z.object({ journeyId: id, enrollmentId: id, reason: z.string().max(60) }),
  },
  "journey.person_removed": {
    scope: "organization",
    payload: z.object({ journeyId: id, enrollmentId: id }),
  },
  "journey.enrollments_moved": {
    scope: "organization",
    payload: z.object({ journeyId: id, toVersionId: id, count: z.number().int().nonnegative() }),
  },
  "outbound.settings_updated": { scope: "organization", payload: z.object({}) },
  "outbound.stop_all_changed": {
    scope: "organization",
    payload: z.object({ stopAll: z.boolean() }),
  },
  "booking.payment_recorded": {
    scope: "organization",
    payload: z.object({ bookingPaymentId: id, bookingId: id }),
  },
  // Document intelligence (Prompt 8)
  "document.received": {
    scope: "organization",
    payload: z.object({ documentId: id, source: z.string() }),
  },
  "document.read": {
    scope: "organization",
    payload: z.object({ documentId: id, pages: z.number().int().nonnegative() }),
  },
  "document.classified": {
    scope: "organization",
    payload: z.object({ documentId: id, type: z.string(), confidence: z.number().int() }),
  },
  "document.linked": {
    scope: "organization",
    payload: z.object({ documentId: id, dealId: id.nullable(), contactId: id.nullable() }),
  },
  "document.extracted": {
    scope: "organization",
    payload: z.object({ documentId: id, runId: id, fields: z.number().int().nonnegative() }),
  },
  "document.original_viewed": {
    scope: "organization",
    payload: z.object({ documentId: id, reason: z.string().max(300) }),
  },
  "document.needs_attention": {
    scope: "organization",
    payload: z.object({ documentId: id, reason: z.string().max(60) }),
  },
  "field.confirmed": {
    scope: "organization",
    payload: z.object({ documentId: id, fieldId: id, key: z.string() }),
  },
  "field.rejected": {
    scope: "organization",
    payload: z.object({ documentId: id, fieldId: id, key: z.string() }),
  },
  "deadline.created": {
    scope: "organization",
    payload: z.object({ deadlineId: id, kind: z.string() }),
  },
  "deadline.overdue": {
    scope: "organization",
    payload: z.object({ deadlineId: id, kind: z.string() }),
  },
  "deadline.completed": {
    scope: "organization",
    payload: z.object({ deadlineId: id, kind: z.string(), how: z.string() }),
  },
  "check.failed": {
    scope: "organization",
    payload: z.object({ checkId: id, code: z.string(), dealId: id.nullable() }),
  },
  "brokerage.invoiceable": {
    scope: "organization",
    payload: z.object({ brokerageItemId: id, dealId: id }),
  },
  "brokerage.paid": {
    scope: "organization",
    payload: z.object({ brokerageItemId: id, dealId: id }),
  },
  "evidence_pack.created": {
    scope: "organization",
    payload: z.object({ dealId: id, manifestSha256: z.string(), files: z.number().int() }),
  },
  "booking.registered": {
    scope: "organization",
    payload: z.object({ bookingId: id, documentId: id.nullable() }),
  },
  "booking.possession_recorded": {
    scope: "organization",
    payload: z.object({ bookingId: id }),
  },
  // --- billing (Prompt 9) ---
  "subscription.started": {
    scope: "organization",
    payload: z.object({ planId: id, interval: z.enum(["MONTHLY", "YEARLY"]), invoiceId: id }),
  },
  "subscription.changed": {
    scope: "organization",
    payload: z.object({
      planId: id,
      interval: z.enum(["MONTHLY", "YEARLY"]),
      effective: z.enum(["NEXT_INVOICE", "NOW"]),
    }),
  },
  "payment.requested": {
    scope: "organization",
    payload: z.object({ paymentId: id, purpose: z.enum(["INVOICE", "TOPUP", "PLAN_START"]) }),
  },
  "payment.succeeded": {
    scope: "organization",
    payload: z.object({
      paymentId: id,
      invoiceId: id.nullable(),
      purpose: z.enum(["INVOICE", "TOPUP", "PLAN_START"]),
      amountMinor: paise,
    }),
  },
  "payment.failed": {
    scope: "organization",
    payload: z.object({ paymentId: id, invoiceId: id.nullable(), reason: z.string().max(100) }),
  },
  "wallet.credited": {
    scope: "organization",
    payload: z.object({ entryId: id, amountMinor: paise, reason: z.string().max(40) }),
  },
  "wallet.debited": {
    scope: "organization",
    payload: z.object({ entryId: id, amountMinor: paise, reason: z.string().max(40) }),
  },
  "wallet.low": {
    scope: "organization",
    payload: z.object({ balanceMinor: z.string().regex(/^-?\d+$/), empty: z.boolean() }),
  },
  "entitlement.blocked": {
    scope: "organization",
    payload: z.object({ action: z.string().max(40), reason: z.string().max(40) }),
  },
  "invoice.issued": {
    scope: "organization",
    payload: z.object({ invoiceId: id, purpose: z.enum(["PLAN", "WALLET_TOPUP", "CREDIT"]) }),
  },
  "credit_note.issued": {
    scope: "organization",
    payload: z.object({ invoiceId: id, forInvoiceId: id }),
  },
  "account.restricted": {
    scope: "organization",
    payload: z.object({ status: z.enum(["RESTRICTED", "SUSPENDED"]), reason: z.string().max(40) }),
  },
  "account.restored": {
    scope: "organization",
    payload: z.object({ status: z.enum(["ACTIVE", "TRIALING"]), reason: z.string().max(40) }),
  },
  "usage.limit_reached": {
    scope: "organization",
    payload: z.object({
      meter: z.enum(["AI_TURNS", "VOICE_MINUTES", "DOCUMENT_PAGES", "CAMPAIGN_SENDS"]),
      level: z.union([z.literal(80), z.literal(100)]),
      period: z.string().regex(/^\d{4}-\d{2}$/),
    }),
  },
  // --- support, service desk and reports (Prompt 10) ---
  "ticket.created": {
    scope: "organization",
    payload: z.object({
      ticketId: id,
      number: z.number().int(),
      source: z.enum(["ASSISTANT", "FORM", "EMAIL", "PROACTIVE", "STAFF", "LIVE_CHAT", "CALLBACK"]),
      priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
    }),
  },
  "ticket.replied": {
    scope: "organization",
    payload: z.object({
      ticketId: id,
      messageId: id,
      author: z.enum(["CUSTOMER", "STAFF", "ASSISTANT", "SYSTEM"]),
    }),
  },
  "ticket.status_changed": {
    scope: "organization",
    payload: z.object({
      ticketId: id,
      from: z.string().max(30),
      to: z.enum(["NEW", "OPEN", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED", "MERGED"]),
    }),
  },
  "ticket.sla_breached": {
    scope: "organization",
    payload: z.object({ ticketId: id, level: z.enum(["WARNING", "BREACHED"]) }),
  },
  "proactive_alert.opened": {
    scope: "organization",
    payload: z.object({
      alertId: id,
      kind: z.string().max(60),
      severity: z.enum(["INFO", "WARNING", "SERIOUS"]),
    }),
  },
  "proactive_alert.resolved": {
    scope: "organization",
    payload: z.object({ alertId: id, kind: z.string().max(60) }),
  },
  "service_request.created": {
    scope: "organization",
    payload: z.object({ requestId: id, category: z.string().max(40), source: z.string().max(20) }),
  },
  "service_request.updated": {
    scope: "organization",
    payload: z.object({
      requestId: id,
      kind: z.enum(["REPLY", "WAITING_ON_BUYER", "STATUS", "ASSIGNED", "BUYER_MESSAGE"]),
      messageId: id.nullable(),
    }),
  },
  "service_request.resolved": { scope: "organization", payload: z.object({ requestId: id }) },
  "service_request.sla_breached": { scope: "organization", payload: z.object({ requestId: id }) },
  "snag.reported": { scope: "organization", payload: z.object({ snagId: id, requestId: id }) },
  "snag.fixed": { scope: "organization", payload: z.object({ snagId: id, requestId: id }) },
  "complaint.flagged": {
    scope: "organization",
    payload: z.object({ requestId: id, terms: z.array(z.string().max(40)).max(10) }),
  },
  "weekly_report.sent": {
    scope: "organization",
    payload: z.object({ week: z.string().regex(/^\d{4}-W\d{2}$/), recipients: z.number().int() }),
  },
} as const satisfies Record<string, { scope: "user" | "organization"; payload: z.ZodType }>;

type Defs = typeof EVENT_DEFINITIONS;
export type EventType = keyof Defs;
export type EventPayload<T extends EventType> = z.infer<Defs[T]["payload"]>;
export type EventScope = "user" | "organization";
export type UserEventType = {
  [K in EventType]: Defs[K]["scope"] extends "user" ? K : never;
}[EventType];
export type OrganizationEventType = Exclude<EventType, UserEventType>;

export const EVENT_TYPES = Object.keys(EVENT_DEFINITIONS) as EventType[];

/** Kept for compatibility: payload schemas by type. */
export const EVENT_PAYLOAD_SCHEMAS = Object.fromEntries(
  EVENT_TYPES.map((t) => [t, EVENT_DEFINITIONS[t].payload]),
) as { [K in EventType]: Defs[K]["payload"] };

export function isEventType(value: string): value is EventType {
  return Object.hasOwn(EVENT_DEFINITIONS, value);
}

export function eventScope(type: EventType): EventScope {
  return EVENT_DEFINITIONS[type].scope;
}

export function parseEventPayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return EVENT_DEFINITIONS[type].payload.parse(payload) as EventPayload<T>;
}

/** Outbox row states. PENDING -> QUEUED -> PROCESSED, or back to PENDING to retry, or FAILED. */
export const OUTBOX_STATUSES = ["PENDING", "QUEUED", "PROCESSED", "FAILED"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

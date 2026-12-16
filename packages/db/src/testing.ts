/**
 * Helpers for integration tests in any package (import from "@eigen/db/testing").
 * They use TEST_DATABASE_URL (app role) and TEST_MIGRATION_DATABASE_URL (owner role).
 */
import { randomUUID } from "node:crypto";
import { loadDotEnv } from "@eigen/shared/node";
import { createDb, type Db } from "./client.ts";
import { createOrganizationWithOwner, createUser } from "./organizations.ts";
import { SYSTEM_ACTOR } from "./outbox.ts";
import {
  addSnag,
  addTicketMessage,
  createServiceRequest,
  createTicket,
  reconcileAlerts,
} from "./support/index.ts";

export { createUser };

export function testDatabaseUrls(): { app: string; owner: string } {
  loadDotEnv();
  const app = process.env.TEST_DATABASE_URL;
  const owner = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!app || !owner) {
    throw new Error(
      "Integration tests need TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL (see .env.example)",
    );
  }
  if (!/test/.test(new URL(app).pathname)) {
    throw new Error("TEST_DATABASE_URL must point at a database whose name contains 'test'");
  }
  return { app, owner };
}

export function createTestDb(options: { transactionTimeoutMs?: number } = {}): Db {
  return createDb({ url: testDatabaseUrls().app, poolSize: 5, ...options });
}

/** Creates a company with a random slug and an owner (fake data). */
export async function createTestOrganization(db: Db, label = "Test Co") {
  const suffix = randomUUID().slice(0, 8);
  return createOrganizationWithOwner(db, {
    name: `${label} ${suffix}`,
    slug: `test-${suffix}`,
    owner: { email: `owner-${suffix}@example.com`, name: `${label} Owner` },
  });
}

/** Creates a verified person with a random example.com email (fake data). */
export async function createTestUser(db: Db, label = "Test Person") {
  const suffix = randomUUID().slice(0, 8);
  return createUser(db, { email: `person-${suffix}@example.com`, name: `${label} ${suffix}` });
}

/** Adds a person to a company with a role (system step, as an accepted invitation would). */
export async function addTestMember(
  db: Db,
  orgId: string,
  userId: string,
  role: "OWNER" | "ADMIN" | "MANAGER" | "AGENT" | "CHANNEL_PARTNER" | "VIEWER",
) {
  return db.withOrg(orgId, (tx) =>
    tx.membership.create({ data: { organizationId: orgId, userId, role } }),
  );
}

/** A fictional phone number (Indian mobile format, 90000 series) that is unique enough for tests. */
let phoneSeq = Math.floor(Math.random() * 100_000);
/**
 * A clearly fictional Indian mobile number. Numbers follow one another from a random start,
 * so one test run never gets the same number twice (random picks did, about once a run).
 */
export function fakePhone(): string {
  phoneSeq = (phoneSeq + 1) % 100_000;
  return `+9190000${String(phoneSeq).padStart(5, "0")}`;
}

/**
 * Creates one row in EVERY CRM table for a company (fake data), as a system step.
 * The isolation test uses it to prove another company can reach none of them; it fails
 * when a new CRM table is added without a row here.
 */
export async function seedCrmFixture(db: Db, orgId: string, userId: string) {
  return db.withOrg(orgId, async (tx) => {
    const team = await tx.team.create({
      data: { organizationId: orgId, name: `Team ${randomUUID().slice(0, 6)}` },
    });
    await tx.teamMember.create({ data: { organizationId: orgId, teamId: team.id, userId } });
    const firm = await tx.channelPartnerFirm.create({
      data: { organizationId: orgId, name: "Fixture Partners (fictional)", status: "EMPANELLED" },
    });
    const project = await tx.project.create({
      data: { organizationId: orgId, name: "Fixture Heights", city: "Pune" },
    });
    const tower = await tx.tower.create({
      data: { organizationId: orgId, projectId: project.id, name: "A" },
    });
    const unit = await tx.unit.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        towerId: tower.id,
        unitNumber: `A-${randomUUID().slice(0, 4)}`,
        floor: 3,
        unitType: "BHK2",
        carpetAreaHundredths: 65_000,
      },
    });
    await tx.priceList.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        baseRateMinorPerSqft: 800_000n,
      },
    });
    const plan = await tx.paymentPlan.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        name: "CLP",
        kind: "CONSTRUCTION_LINKED",
      },
    });
    await tx.paymentPlanMilestone.create({
      data: {
        organizationId: orgId,
        paymentPlanId: plan.id,
        position: 1,
        name: { en: "On booking" },
        percentBps: 10_000,
        dueRule: "ON_BOOKING",
      },
    });
    await tx.crmFile.create({
      data: {
        organizationId: orgId,
        entityType: "PROJECT",
        entityId: project.id,
        kind: "BROCHURE",
        fileName: "brochure.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        storageKey: `organizations/${orgId}/fixture.pdf`,
      },
    });
    const contact = await tx.contact.create({
      data: { organizationId: orgId, name: "Fixture Buyer", ownerUserId: userId },
    });
    const phone = fakePhone();
    await tx.contactPhone.create({
      data: { organizationId: orgId, contactId: contact.id, e164: phone, isPrimary: true },
    });
    await tx.contactEmail.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        email: `buyer-${randomUUID().slice(0, 6)}@example.com`,
      },
    });
    await tx.consentRecord.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        channel: "WHATSAPP",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "fixture",
        evidence: "test data",
      },
    });
    await tx.suppression.create({
      data: {
        organizationId: orgId,
        kind: "EMAIL",
        value: `stop-${randomUUID().slice(0, 6)}@example.com`,
        reason: "fixture",
      },
    });
    await tx.dndCheck.create({
      data: {
        organizationId: orgId,
        e164: phone,
        status: "NOT_REGISTERED",
        provider: "fixture",
        checkedAt: new Date(),
      },
    });
    await tx.recordShare.create({
      data: { organizationId: orgId, entityType: "CONTACT", entityId: contact.id, userId },
    });
    const enquiry = await tx.enquiry.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        purpose: "BUY_SELF_USE",
        ownerUserId: userId,
      },
    });
    await tx.enquiryRequirementVersion.create({
      data: {
        organizationId: orgId,
        enquiryId: enquiry.id,
        version: 1,
        requirement: {},
        changedFields: [],
        source: "USER",
      },
    });
    await tx.enquirySuggestion.create({
      data: {
        organizationId: orgId,
        enquiryId: enquiry.id,
        field: "financing",
        suggestedValue: "LOAN",
        source: "AI_ADVISOR",
      },
    });
    await tx.enquiryInterest.create({
      data: { organizationId: orgId, enquiryId: enquiry.id, projectId: project.id },
    });
    await tx.listing.create({
      data: {
        organizationId: orgId,
        kind: "RENT",
        title: "Fixture flat",
        city: "Pune",
        unitType: "BHK1",
      },
    });
    const stage = await tx.pipelineStage.findFirstOrThrow({ orderBy: { position: "asc" } });
    const deal = await tx.deal.create({
      data: {
        organizationId: orgId,
        title: "Fixture deal",
        stageId: stage.id,
        ownerUserId: userId,
        unitId: unit.id,
      },
    });
    await tx.dealContact.create({
      data: { organizationId: orgId, dealId: deal.id, contactId: contact.id, isMain: true },
    });
    await tx.siteVisit.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        dealId: deal.id,
        scheduledAt: new Date(Date.now() + 86_400_000),
      },
    });
    await tx.activity.create({
      data: { organizationId: orgId, type: "NOTE", contactId: contact.id, body: "fixture" },
    });
    await tx.crmTask.create({
      data: {
        organizationId: orgId,
        title: "Call back",
        ownerUserId: userId,
        dueDate: new Date("2026-12-31"),
      },
    });
    await tx.savedView.create({
      data: { organizationId: orgId, userId, entity: "DEALS", name: "Mine", filters: {} },
    });
    await tx.assignmentRule.create({
      data: { organizationId: orgId, name: "Everyone", userIds: [userId] },
    });
    await tx.hold.create({
      data: {
        organizationId: orgId,
        unitId: unit.id,
        dealId: deal.id,
        status: "RELEASED",
        expiresAt: new Date(),
      },
    });
    const booking = await tx.booking.create({
      data: {
        organizationId: orgId,
        reference: `BK-${randomUUID().slice(0, 6)}`,
        unitId: unit.id,
        dealId: deal.id,
        status: "CANCELLED",
        bookingDate: new Date("2026-12-01"),
        bookingAmountMinor: 0n,
        costSheet: {},
        paymentSchedule: [],
      },
    });
    await tx.leadRegistration.create({
      data: {
        organizationId: orgId,
        firmId: firm.id,
        contactId: contact.id,
        e164: phone,
        protectionEndsAt: new Date(Date.now() - 1000),
      },
    });
    await tx.attributionEvidence.create({
      data: {
        organizationId: orgId,
        dealId: deal.id,
        firmId: firm.id,
        kind: "NOTE",
        details: { note: "fixture" },
      },
    });
    const siteKey = await tx.leadCaptureKey.create({
      data: {
        organizationId: orgId,
        siteKey: `sk_${randomUUID().replace(/-/g, "")}`,
        name: "Fixture site",
        allowedDomains: ["example.com"],
        consentText: { en: "I agree to be contacted." },
        consentVersion: "v1",
      },
    });
    await tx.importJob.create({
      data: {
        organizationId: orgId,
        userId,
        kind: "CONTACTS",
        fileName: "contacts.csv",
        storageKey: "x",
      },
    });
    // Notification hub rows (so the isolation test covers every hub table).
    await tx.organizationDataKey.create({
      data: { organizationId: orgId, version: 1, wrappedKey: "fixture", masterKeyVersion: 1 },
    });
    await tx.messagingSettings.create({ data: { organizationId: orgId } });
    const connection = await tx.channelConnection.create({
      data: {
        organizationId: orgId,
        channel: "WHATSAPP",
        provider: "FAKE",
        name: "Fixture WhatsApp",
        settings: { phoneNumber: phone },
      },
    });
    const template = await tx.messageTemplate.create({
      data: { organizationId: orgId, key: "fixture", name: "Fixture", purpose: "SERVICE" },
    });
    await tx.templateVersion.create({
      data: {
        organizationId: orgId,
        templateId: template.id,
        channel: "WHATSAPP",
        locale: "en",
        version: 1,
        body: "Hello {{name}}",
      },
    });
    const conversation = await tx.conversation.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        channel: "WHATSAPP",
        connectionId: connection.id,
        address: phone,
      },
    });
    await tx.conversationNote.create({
      data: {
        organizationId: orgId,
        conversationId: conversation.id,
        authorUserId: userId,
        body: "n",
      },
    });
    const message = await tx.message.create({
      data: {
        organizationId: orgId,
        recipientType: "CONTACT",
        contactId: contact.id,
        purpose: "SERVICE",
        status: "QUEUED",
        idempotencyKey: `fixture-${randomUUID()}`,
        conversationId: conversation.id,
      },
    });
    await tx.messageStatusEvent.create({
      data: { organizationId: orgId, messageId: message.id, status: "QUEUED", source: "fixture" },
    });
    await tx.webhookEvent.create({
      data: {
        organizationId: orgId,
        connectionId: connection.id,
        provider: "FAKE",
        bodyHash: randomUUID(),
        payload: {},
      },
    });
    await tx.fakeProviderMessage.create({
      data: {
        organizationId: orgId,
        channel: "WHATSAPP",
        toAddress: phone,
        providerMessageId: randomUUID(),
        payload: {},
      },
    });
    await tx.inAppNotification.create({
      data: { organizationId: orgId, userId, kind: "SYSTEM_ALERT", title: "Fixture" },
    });
    await tx.notificationPreference.create({
      data: { organizationId: orgId, userId, kind: "TASK_DUE", delivery: "IN_APP" },
    });
    await tx.notificationDigestSetting.create({ data: { organizationId: orgId, userId } });

    // AI advisor (Prompt 5).
    await tx.advisorSettings.create({ data: { organizationId: orgId } });
    await tx.projectVisitSlots.create({ data: { organizationId: orgId, projectId: project.id } });
    const widget = await tx.widgetSession.create({
      data: { organizationId: orgId, siteKeyId: siteKey.id, tokenHash: randomUUID() },
    });
    const advisorSession = await tx.advisorSession.create({
      data: {
        organizationId: orgId,
        channel: "WEB_CHAT",
        contactId: contact.id,
        widgetSessionId: widget.id,
      },
    });
    const customerMessage = await tx.advisorMessage.create({
      data: { organizationId: orgId, sessionId: advisorSession.id, role: "CUSTOMER", text: "Hi" },
    });
    await tx.advisorTurn.create({
      data: {
        organizationId: orgId,
        sessionId: advisorSession.id,
        customerMessageId: customerMessage.id,
      },
    });
    const knowledge = await tx.knowledgeSource.create({
      data: {
        organizationId: orgId,
        kind: "FAQ",
        title: "Parking",
        question: "Is parking included?",
        answer: "One covered parking space is included.",
      },
    });
    await tx.knowledgeChunk.create({
      data: {
        organizationId: orgId,
        sourceId: knowledge.id,
        locale: "en",
        position: 0,
        content: "One covered parking space is included.",
      },
    });
    await tx.customerVerification.create({
      data: {
        organizationId: orgId,
        sessionId: advisorSession.id,
        contactId: contact.id,
        phone,
        channel: "SMS",
        codeHash: "fixture",
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    });
    await tx.contactSuggestion.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        field: "preferredLocale",
        currentValue: "en",
        suggestedValue: "hi",
        source: "AI_ADVISOR",
      },
    });
    // Voice advisor (Prompt 6).
    const number = await tx.phoneNumber.create({
      data: {
        organizationId: orgId,
        e164: `+9190001${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`,
        purpose: "INBOUND_ADVISOR",
        series: "MOBILE",
        provider: "FAKE",
      },
    });
    await tx.voiceSettings.create({ data: { organizationId: orgId } });
    const call = await tx.call.create({
      data: {
        organizationId: orgId,
        direction: "INBOUND",
        fromNumber: phone,
        toNumber: number.e164,
        phoneNumberId: number.id,
        contactId: contact.id,
        roomName: `call-${randomUUID()}`,
      },
    });
    await tx.callTurn.create({
      data: {
        organizationId: orgId,
        callId: call.id,
        seq: 1,
        speaker: "CALLER",
        text: "Hello",
        atMs: 0,
      },
    });
    await tx.callToolUse.create({
      data: { organizationId: orgId, callId: call.id, name: "search_properties", ok: true },
    });
    await tx.callWebhookEvent.create({
      data: {
        organizationId: orgId,
        source: "LIVEKIT",
        callId: call.id,
        bodyHash: randomUUID(),
        payload: { event: "room_finished" },
      },
    });
    // Voice tuning lab and replay tests (ADR 0085, ADR 0089).
    const profileA = await tx.voiceProfile.create({
      data: { organizationId: orgId, name: "Profile A", isActive: true },
    });
    const profileB = await tx.voiceProfile.create({
      data: { organizationId: orgId, name: "Profile B", version: 2 },
    });
    await tx.voiceAbTest.create({
      data: {
        organizationId: orgId,
        name: "A or B",
        profileAId: profileA.id,
        profileBId: profileB.id,
      },
    });
    await tx.callReviewTag.create({
      data: { organizationId: orgId, callId: call.id, turnSeq: 1, tag: "SLOW_REPLY" },
    });
    await tx.voiceReplayCase.create({
      data: { organizationId: orgId, callId: call.id, turnSeq: 1, tag: "SLOW_REPLY" },
    });
    // Campaigns and journeys (Prompt 7).
    await tx.bookingPayment.create({
      data: {
        organizationId: orgId,
        bookingId: booking.id,
        amountMinor: 100_000n,
        paidOn: new Date("2026-12-02"),
      },
    });
    await tx.outboundSettings.create({ data: { organizationId: orgId } });
    await tx.companyHoliday.create({
      data: { organizationId: orgId, date: new Date("2026-12-25"), name: "Fixture holiday" },
    });
    const audience = await tx.audience.create({
      data: { organizationId: orgId, name: "Fixture list", kind: "LIST", createdByUserId: userId },
    });
    await tx.audienceMember.create({
      data: { organizationId: orgId, audienceId: audience.id, contactId: contact.id },
    });
    const campaign = await tx.campaign.create({
      data: {
        organizationId: orgId,
        name: "Fixture campaign",
        purpose: "SERVICE",
        serviceReason: "Fixture service reminder",
        channels: ["EMAIL"],
        audienceId: audience.id,
        startAt: new Date(),
        createdByUserId: userId,
      },
    });
    const enrollment = await tx.campaignEnrollment.create({
      data: { organizationId: orgId, campaignId: campaign.id, contactId: contact.id },
    });
    await tx.campaignEnrollmentEvent.create({
      data: {
        organizationId: orgId,
        enrollmentId: enrollment.id,
        campaignId: campaign.id,
        contactId: contact.id,
        toStatus: "PENDING",
      },
    });
    const journey = await tx.journey.create({
      data: { organizationId: orgId, name: "Fixture journey", trigger: "NEW_ENQUIRY" },
    });
    const version = await tx.journeyVersion.create({
      data: {
        organizationId: orgId,
        journeyId: journey.id,
        version: 1,
        steps: [{ id: "w", type: "WAIT", minutes: 5 }],
        exitRules: [],
      },
    });
    const journeyEnrollment = await tx.journeyEnrollment.create({
      data: {
        organizationId: orgId,
        journeyId: journey.id,
        versionId: version.id,
        contactId: contact.id,
        triggerKey: `fixture-${randomUUID()}`,
        status: "EXITED",
      },
    });
    await tx.journeyStepRun.create({
      data: {
        organizationId: orgId,
        enrollmentId: journeyEnrollment.id,
        journeyId: journey.id,
        versionId: version.id,
        contactId: contact.id,
        stepId: "w",
        outcome: "DONE",
      },
    });
    await tx.outboundTouch.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        campaignId: campaign.id,
        channel: "EMAIL",
      },
    });
    // Documents, deadlines and brokerage (Prompt 8).
    const document = await tx.document.create({
      data: {
        organizationId: orgId,
        type: "AGREEMENT_FOR_SALE",
        status: "READY",
        source: "SEED",
        fileName: "fixture.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        sha256: "0".repeat(64),
        dealId: deal.id,
        contactId: contact.id,
        uploadedByUserId: userId,
      },
    });
    await tx.documentPage.create({
      data: {
        organizationId: orgId,
        documentId: document.id,
        pageNumber: 1,
        text: "Possession date: 31/12/2027",
        textStandard: "Possession date: 31/12/2027",
        markdown: "Possession date: 31/12/2027",
        method: "FAKE",
        language: "en",
      },
    });
    const run = await tx.extractionRun.create({
      data: {
        organizationId: orgId,
        documentId: document.id,
        kind: "EXTRACT",
        schemaVersion: "AGREEMENT_FOR_SALE@1",
        promptVersion: "documents-v1",
        model: "fake",
      },
    });
    const field = await tx.extractedField.create({
      data: {
        organizationId: orgId,
        documentId: document.id,
        runId: run.id,
        key: "possessionDate",
        valueType: "DATE",
        value: "2027-12-31",
        displayValue: "31 Dec 2027",
        quote: "31/12/2027",
        page: 1,
        confidence: 90,
        status: "CONFIRMED",
      },
    });
    await tx.documentActivity.create({
      data: { organizationId: orgId, documentId: document.id, action: "RECEIVED" },
    });
    await tx.documentChunk.create({
      data: {
        organizationId: orgId,
        documentId: document.id,
        page: 1,
        position: 0,
        content: "Possession date: 31/12/2027",
      },
    });
    await tx.documentSettings.create({ data: { organizationId: orgId } });
    await tx.deadline.create({
      data: {
        organizationId: orgId,
        kind: "POSSESSION",
        title: { en: "Possession" },
        dueDate: new Date("2027-12-31"),
        source: "DOCUMENT_FIELD",
        sourceKey: `field:${field.id}`,
        dealId: deal.id,
        documentId: document.id,
        fieldId: field.id,
      },
    });
    await tx.brokerageItem.create({
      data: {
        organizationId: orgId,
        dealId: deal.id,
        termsSource: "MANUAL",
        terms: { ratePercent: 2 },
        termsNote: "Fixture terms",
        expectedMinor: 100_000n,
        calculation: { base: "5000000", ratePercent: 2 },
      },
    });
    await tx.documentChecklist.create({
      data: { organizationId: orgId, dealId: deal.id, kind: "NEW_BOOKING_PRIMARY" },
    });
    await tx.documentCheck.create({
      data: {
        organizationId: orgId,
        code: "POSSESSION_PASSED",
        dealId: deal.id,
        dedupeKey: `fixture:${deal.id}`,
      },
    });
    // Billing (Prompt 9): the account and the trial credit come with the company; add an
    // invoice, a payment request and a usage row.
    const invoice = await tx.invoice.create({
      data: {
        organizationId: orgId,
        purpose: "PLAN",
        number: `FX/${randomUUID().slice(0, 12)}`,
        financialYear: "2026-27",
        issueDate: new Date("2026-12-07T00:00:00Z"),
        dueDate: new Date("2026-12-07T00:00:00Z"),
        supplier: { name: "Fixture supplier", stateCode: "29" },
        customer: { name: "Fixture customer", stateCode: "29" },
        placeOfSupply: "29",
        b2b: false,
        lines: [],
        subtotalMinor: 100n,
        cgstMinor: 9n,
        sgstMinor: 9n,
        totalMinor: 118n,
        amountInWords: "Rupees one and paise eighteen only",
      },
    });
    await tx.billingPayment.create({
      data: {
        organizationId: orgId,
        invoiceId: invoice.id,
        purpose: "INVOICE",
        provider: "FAKE",
        amountMinor: 118n,
        idempotencyKey: `fixture:${invoice.id}`,
      },
    });
    await tx.usageRecord.create({
      data: {
        organizationId: orgId,
        meter: "AI_TURNS",
        quantity: 1,
        period: "2026-12",
        sourceEventId: randomUUID(),
        occurredAt: new Date("2026-12-07T05:30:00Z"),
      },
    });
    // Support and service desk (Prompt 10).
    const ticket = await createTicket(tx, {
      orgId,
      subject: "Fixture ticket",
      body: "Fixture question",
      category: "OTHER",
      priority: "NORMAL",
      source: "FORM",
      requesterUserId: userId,
      actor: SYSTEM_ACTOR,
    });
    await addTicketMessage(tx, {
      ticketId: ticket.id,
      author: "CUSTOMER",
      authorUserId: userId,
      body: "More detail",
      internal: false,
      actor: SYSTEM_ACTOR,
    });
    await tx.supportAttachment.create({
      data: {
        organizationId: orgId,
        ticketId: ticket.id,
        fileName: "screen.png",
        contentType: "image/png",
        sizeBytes: 10,
      },
    });
    await tx.supportCallback.create({
      data: { organizationId: orgId, ticketId: ticket.id, phone: "+919990000000" },
    });
    await tx.supportAccessRequest.create({
      data: {
        organizationId: orgId,
        ticketId: ticket.id,
        requestedByUserId: userId,
        reason: "Fixture",
      },
    });
    await tx.supportAssistantTurn.create({
      data: {
        organizationId: orgId,
        userId,
        sessionId: randomUUID(),
        question: "Why?",
        promptVersion: "v1",
      },
    });
    await reconcileAlerts(tx, orgId, [{ kind: "WALLET_LOW", facts: { balance: "1" } }]);
    const request = await createServiceRequest(tx, {
      orgId,
      contactId: contact.id,
      category: "SNAG_DEFECT",
      subject: "Fixture snag list",
      source: "STAFF",
      actor: SYSTEM_ACTOR,
    });
    await tx.serviceRequestMessage.create({
      data: { organizationId: orgId, requestId: request.id, author: "STAFF", body: "Noted" },
    });
    await addSnag(tx, {
      orgId,
      requestId: request.id,
      room: "KITCHEN",
      category: "PLUMBING",
      description: "Fixture leak",
      actor: SYSTEM_ACTOR,
    });
    await tx.serviceDeskSettings.upsert({
      where: { organizationId: orgId },
      create: { organizationId: orgId, referencePrefix: "SR" },
      update: {},
    });
    await tx.dashboardDailyStat.create({
      data: { organizationId: orgId, day: new Date("2026-12-05T00:00:00Z"), metric: "leads_new" },
    });
    await tx.dataPrincipalRequest.create({
      data: {
        organizationId: orgId,
        contactId: contact.id,
        contactName: "Fixture contact",
        kind: "ACCESS_EXPORT",
        requestedByUserId: userId,
        dueAt: new Date(Date.now() + 7 * 86_400_000),
      },
    });
    return {
      document,
      team,
      firm,
      project,
      tower,
      unit,
      plan,
      contact,
      phone,
      enquiry,
      deal,
      stage,
      number,
      call,
      booking,
      audience,
      campaign,
      journey,
    };
  });
}

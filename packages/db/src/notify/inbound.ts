import type { ChannelConnection, Message } from "@prisma/client";
import { detectOptKeyword } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { pickAssignee } from "../crm/assignment.ts";
import { recordConsent, type DndRegistry } from "../crm/consent.ts";
import { createContact, findDuplicateContact } from "../crm/contacts.ts";
import { createEnquiry } from "../crm/enquiries.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { HubError, sendNotification, type SendResult } from "./send.ts";

export interface InboundMessage {
  organizationId: string;
  connection: Pick<ChannelConnection, "id" | "provider">;
  channel: "WHATSAPP" | "SMS";
  /** The customer's number (E.164). */
  from: string;
  /** WhatsApp profile name, if the provider sends one. */
  profileName?: string | null;
  text?: string | null;
  providerMessageId: string;
  media?: { key: string; type: string } | null;
  at: Date;
}

export interface InboundResult {
  message: Message;
  /** False when this provider message was already recorded (webhook replay). */
  created: boolean;
  contactId: string;
  newContact: boolean;
  keyword: "OPT_OUT" | "OPT_IN" | null;
  /** The confirmation sent for STOP or START (to be delivered by the worker). */
  confirmation?: SendResult | null;
}

const preview = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 140);

/**
 * A customer message arrived (WhatsApp or SMS). Recorded once per provider message id:
 *  - the number is matched to a contact; an unknown number becomes a new contact with an
 *    enquiry, assigned by the company's assignment rules;
 *  - the conversation is opened (unread count, 24-hour window);
 *  - a first message from the customer is recorded as service consent for that channel
 *    (only if there is no consent record yet: a withdrawal is never overwritten);
 *  - STOP-type words withdraw marketing consent for the channel at once and send ONE
 *    confirmation; START-type words grant it again, with the message as evidence.
 */
export async function recordInbound(
  tx: TenantTx,
  input: InboundMessage,
  options: { dnd?: DndRegistry } = {},
): Promise<InboundResult> {
  const orgId = input.organizationId;
  const existing = await tx.message.findFirst({
    where: {
      connectionId: input.connection.id,
      providerMessageId: input.providerMessageId,
      direction: "INBOUND",
    },
  });
  if (existing) {
    return {
      message: existing,
      created: false,
      contactId: existing.contactId!,
      newContact: false,
      keyword: null,
    };
  }
  const actor: EventActor = { type: "SYSTEM", label: `${input.channel.toLowerCase()} message` };

  // Contact: matched by phone across the whole company (system context), or created.
  let contactId = (await findDuplicateContact(tx, [input.from]))?.contactId ?? null;
  let newContact = false;
  if (contactId) {
    const c = await tx.contact.findUnique({ where: { id: contactId } });
    if (c?.mergedIntoId) contactId = c.mergedIntoId;
  } else {
    const organization = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
    const owner = await pickAssignee(tx, { locale: organization.defaultLocale });
    const source = input.channel === "WHATSAPP" ? "WHATSAPP" : "OTHER";
    const contact = await createContact(
      tx,
      orgId,
      {
        name: input.profileName?.trim() || input.from,
        phones: [{ e164: input.from, isPrimary: true }],
        preferredLocale: organization.defaultLocale,
        preferredLocaleSource: "DEFAULT",
        source,
        sourceDetail: input.channel === "SMS" ? "SMS" : null,
        ownerUserId: owner,
      },
      actor,
    );
    await createEnquiry(
      tx,
      orgId,
      {
        contactId: contact.id,
        purpose: "BUY_SELF_USE",
        purposeConfirmed: false,
        source,
        sourceDetail: input.channel === "SMS" ? "SMS" : null,
        ownerUserId: owner,
        channelPartnerFirmId: null,
        requirement: {},
        projectIds: [],
        listingIds: [],
      },
      actor,
    );
    contactId = contact.id;
    newContact = true;
  }
  const contact = await tx.contact.findUniqueOrThrow({ where: { id: contactId } });

  const conversation = await tx.conversation.upsert({
    where: {
      organizationId_contactId_channel: {
        organizationId: orgId,
        contactId,
        channel: input.channel,
      },
    },
    create: {
      organizationId: orgId,
      contactId,
      channel: input.channel,
      connectionId: input.connection.id,
      address: input.from,
      assignedUserId: contact.ownerUserId,
      unreadCount: 1,
      lastInboundAt: input.at,
      lastMessageAt: input.at,
      lastPreview: input.text ? preview(input.text) : null,
    },
    update: {
      status: "OPEN",
      unreadCount: { increment: 1 },
      lastInboundAt: input.at,
      lastMessageAt: input.at,
      address: input.from,
      connectionId: input.connection.id,
      lastPreview: input.text ? preview(input.text) : null,
    },
  });

  const message = await tx.message.create({
    data: {
      organizationId: orgId,
      direction: "INBOUND",
      recipientType: "CONTACT",
      contactId,
      purpose: "SERVICE",
      status: "RECEIVED",
      idempotencyKey: `inbound:${input.connection.id}:${input.providerMessageId}`,
      channel: input.channel,
      toAddress: input.from,
      bodyText: input.text ?? null,
      mediaKey: input.media?.key ?? null,
      mediaType: input.media?.type ?? null,
      connectionId: input.connection.id,
      provider: input.connection.provider,
      providerMessageId: input.providerMessageId,
      conversationId: conversation.id,
      createdAt: input.at,
    },
  });
  await tx.messageStatusEvent.create({
    data: {
      organizationId: orgId,
      messageId: message.id,
      status: "RECEIVED",
      source: `webhook:${input.connection.provider.toLowerCase()}`,
      occurredAt: input.at,
    },
  });

  // The customer wrote first: service messages on this channel are expected.
  const serviceConsent = await tx.consentRecord.findFirst({
    where: { contactId, channel: input.channel, purpose: "SERVICE" },
  });
  if (!serviceConsent) {
    await recordConsent(
      tx,
      orgId,
      {
        contactId,
        channel: input.channel,
        purpose: "SERVICE",
        status: "GRANTED",
        source: `${input.channel} message from the customer`,
        evidence: `The customer messaged first (provider message ${input.providerMessageId}).`,
        recordedAt: input.at,
      },
      actor,
    );
  }

  const keyword = detectOptKeyword(input.text);
  let confirmation: SendResult | null = null;
  if (keyword) {
    await recordConsent(
      tx,
      orgId,
      {
        contactId,
        channel: input.channel,
        purpose: "MARKETING",
        status: keyword === "OPT_OUT" ? "WITHDRAWN" : "GRANTED",
        source: `reply keyword on ${input.channel}`,
        evidence: `The customer replied "${(input.text ?? "").trim().slice(0, 60)}" (provider message ${input.providerMessageId}).`,
        recordedAt: input.at,
      },
      actor,
    );
    try {
      confirmation = await sendNotification(
        tx,
        {
          organizationId: orgId,
          recipient: { type: "CONTACT", contactId },
          purpose: "SERVICE",
          templateKey: keyword === "OPT_OUT" ? "opt_out_confirmed" : "opt_in_confirmed",
          channels: [input.channel],
          idempotencyKey: `opt-confirm:${message.id}`,
          // One confirmation per day, however many times STOP is sent.
          dedupe: { key: `opt-confirm:${keyword}:${input.channel}`, windowMinutes: 24 * 60 },
          priority: "URGENT",
          now: input.at,
        },
        options,
      );
    } catch (error) {
      if (!(error instanceof HubError && error.code === "TEMPLATE_NOT_FOUND")) throw error;
    }
  }

  await emitEvent(tx, {
    type: "message.received",
    organizationId: orgId,
    payload: {
      messageId: message.id,
      contactId,
      conversationId: conversation.id,
      channel: input.channel,
      newContact,
    },
    actor,
    entity: { type: "message", id: message.id },
  });
  return { message, created: true, contactId, newContact, keyword, confirmation };
}

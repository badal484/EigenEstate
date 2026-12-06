/**
 * Demo support data (local only): two tickets (one answered by support, one resolved and
 * rated), three buyer service requests (a payment question, a snag list with two snags, and a
 * serious complaint), and 14 days of dashboard numbers. Safe to run again (skips a company that
 * already has tickets). FAKE data only; buyer messages go through the hub to simulated channels.
 */
import { addDays, todayIn } from "@eigen/shared";
import type { Db } from "../src/client.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  addServiceMessage,
  addSnag,
  addTicketMessage,
  buildDailyStats,
  createServiceRequest,
  createTicket,
  rateTicket,
  setTicketStatus,
} from "../src/support/index.ts";

interface DemoCompany {
  id: string;
  owner: { id: string };
}

export async function seedSupport(db: Db, company: DemoCompany): Promise<string> {
  const orgId = company.id;
  const owner = { type: "USER" as const, userId: company.owner.id };
  const done = await db.withOrg(orgId, async (tx) => {
    if ((await tx.supportTicket.count()) > 0) return false;
    const t1 = await createTicket(tx, {
      orgId,
      subject: "WhatsApp template rejected",
      body: "Our site visit reminder template was rejected by Meta. What should we change?",
      category: "MESSAGING",
      priority: "NORMAL",
      source: "FORM",
      requesterUserId: company.owner.id,
      actor: owner,
    });
    await addTicketMessage(tx, {
      ticketId: t1.id,
      author: "STAFF",
      authorUserId: null,
      body: "Meta asks that reminder templates do not include offers. Please remove the discount line and submit again.",
      actor: SYSTEM_ACTOR,
    });
    const t2 = await createTicket(tx, {
      orgId,
      subject: "How do I add a second caller ID?",
      body: "We bought a second number for the Pune office.",
      category: "VOICE",
      priority: "LOW",
      source: "ASSISTANT",
      requesterUserId: company.owner.id,
      actor: owner,
    });
    await setTicketStatus(tx, { ticketId: t2.id, status: "RESOLVED", actor: SYSTEM_ACTOR });
    await rateTicket(tx, { ticketId: t2.id, score: 5 });

    const contacts = await tx.contact.findMany({ orderBy: { createdAt: "asc" }, take: 3 });
    if (contacts.length < 3) return true;
    const pay = await createServiceRequest(tx, {
      orgId,
      contactId: contacts[0]!.id,
      category: "PAYMENT_QUERY",
      subject: "Receipt for the second instalment",
      description: "I paid the second instalment last week. Please send the receipt.",
      source: "WHATSAPP",
      actor: SYSTEM_ACTOR,
    });
    await addServiceMessage(tx, {
      orgId,
      requestId: pay.id,
      author: "STAFF",
      authorUserId: company.owner.id,
      body: "Thank you. We have asked accounts for the receipt and will share it today.",
      actor: owner,
    });
    const snag = await createServiceRequest(tx, {
      orgId,
      contactId: contacts[1]!.id,
      category: "SNAG_DEFECT",
      subject: "Snags found at pre-handover visit",
      source: "STAFF",
      createdByUserId: company.owner.id,
      actor: owner,
    });
    for (const s of [
      { room: "KITCHEN", category: "PLUMBING", description: "Sink tap leaks when fully open" },
      { room: "BEDROOM", category: "PAINT", description: "Patch on the wall next to the window" },
    ]) {
      await addSnag(tx, { orgId, requestId: snag.id, ...s, actor: owner });
    }
    await createServiceRequest(tx, {
      orgId,
      contactId: contacts[2]!.id,
      category: "COMPLAINT",
      subject: "Possession delayed again",
      description:
        "Possession is delayed by four months. I will file a RERA complaint if this continues.",
      source: "EMAIL",
      actor: SYSTEM_ACTOR,
    });
    return true;
  });
  // Dashboard numbers for the last 14 days (from the demo records above and earlier seeds).
  const today = todayIn("Asia/Kolkata");
  let rows = 0;
  for (let i = 1; i <= 14; i++) {
    rows += await db.withOrg(orgId, (tx) => buildDailyStats(tx, orgId, addDays(today, -i)));
  }
  return `${done ? "2 tickets, 3 service requests, 2 snags" : "exists"}, ${rows} dashboard rows`;
}

/**
 * Demo messaging setup (local only): the starter templates (WhatsApp and SMS marked approved
 * with made-up provider ids) and SIMULATED WhatsApp, SMS and email connections, so messages
 * can be tried in the message simulator without any real account. Safe to run again.
 */
import type { Db } from "../src/client.ts";
import { emitEvent, SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  approveStarterTemplatesForLocalUse,
  installStarterTemplates,
} from "../src/notify/templates.ts";

const FAKE = {
  WHATSAPP: { name: "WhatsApp (simulated)", settings: { displayPhone: "+91 90000 00000" } },
  SMS: {
    name: "SMS (simulated)",
    settings: { dltEntityId: "1101000000000000000", defaultHeader: "EIGENX" },
  },
  EMAIL: {
    name: "Email (simulated)",
    settings: { fromEmail: "no-reply@example.com", fromName: "Eigen Estate (local)" },
  },
} as const;

export async function seedNotify(db: Db, company: { id: string }): Promise<string> {
  return db.withOrg(company.id, async (tx) => {
    const templates = await installStarterTemplates(tx, company.id, { approveForLocalUse: true });
    const approved = await approveStarterTemplatesForLocalUse(tx);
    let connected = 0;
    for (const channel of ["WHATSAPP", "SMS", "EMAIL"] as const) {
      const existing = await tx.channelConnection.findFirst({
        where: { channel, status: { not: "DISCONNECTED" } },
      });
      if (existing) continue;
      const c = await tx.channelConnection.create({
        data: {
          organizationId: company.id,
          channel,
          provider: "FAKE",
          name: FAKE[channel].name,
          settings: { ...FAKE[channel].settings },
        },
      });
      await emitEvent(tx, {
        type: "connection.created",
        organizationId: company.id,
        payload: { connectionId: c.id, channel },
        actor: SYSTEM_ACTOR,
        metadata: { provider: "FAKE" },
      });
      connected++;
    }
    return `${templates} templates installed, ${approved} approved locally, ${connected} simulated channels`;
  });
}

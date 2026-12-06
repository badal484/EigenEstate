/**
 * Demo web chat (local only): one finished conversation between a website visitor and the AI
 * advisor, so the advisor screens show what a conversation looks like. Nothing is sent: the
 * rows are written as already finished. Safe to run again: skips a company that has a web chat.
 */
import type { Db } from "../src/client.ts";

interface DemoCompany {
  id: string;
}

const MINUTE = 60_000;

export async function seedAdvisor(db: Db, company: DemoCompany, index: number): Promise<string> {
  const isBrokerage = index === 0;
  const project = isBrokerage ? "Riverside Greens (Demo)" : "Gomti Vihar Residency (Demo)";
  const locality = isBrokerage ? "Baner" : "Gomti Nagar";
  return db.withOrg(company.id, async (tx) => {
    if (await tx.advisorSession.findFirst({ where: { channel: "WEB_CHAT" } })) return "exists";
    const start = new Date(Date.now() - 2 * 24 * 60 * MINUTE);
    const lines: { role: "CUSTOMER" | "ADVISOR"; text: string }[] = [
      { role: "CUSTOMER", text: `Do you have 2 BHK homes in ${locality}?` },
      {
        role: "ADVISOR",
        text: `Yes. ${project} in ${locality} has 2 BHK homes. Would you like the price list or a site visit?`,
      },
      { role: "CUSTOMER", text: "Is the site visit free?" },
      {
        role: "ADVISOR",
        text: "Yes, site visits are free. I can book one for you, or a colleague can call you.",
      },
    ];
    const session = await tx.advisorSession.create({
      data: {
        organizationId: company.id,
        channel: "WEB_CHAT",
        status: "CLOSED",
        locale: "en",
        script: "latin",
        introducedAt: start,
        turnCount: 2,
        lastCustomerAt: new Date(start.getTime() + 2 * MINUTE),
        createdAt: start,
      },
    });
    for (const [i, line] of lines.entries()) {
      await tx.advisorMessage.create({
        data: {
          organizationId: company.id,
          sessionId: session.id,
          role: line.role,
          text: line.text,
          promptVersion: line.role === "ADVISOR" ? "v1" : null,
          createdAt: new Date(start.getTime() + i * MINUTE),
        },
      });
    }
    return "1 finished web chat";
  });
}

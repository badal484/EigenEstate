/**
 * Demo team (local only): one person for every other role in each demo company, so each role
 * can be tried and checked (`pnpm audit:app`). FAKE people with example.com addresses and no
 * password; sign in with the FAKE Google page as their email. The agent is given the first
 * three buyers (and their enquiries and deals), so their own-records view is not empty; the
 * channel partner belongs to the company's demo partner firm. Safe to run again.
 */
import type { MembershipRole } from "@prisma/client";
import type { Db } from "../src/client.ts";
import { createUser } from "../src/organizations.ts";

interface DemoCompany {
  id: string;
  slug: string;
}

/** Role → the local part of the demo email and a display name. */
const TEAM: Array<{ role: MembershipRole; who: string; name: string }> = [
  { role: "ADMIN", who: "admin", name: "Demo Admin" },
  { role: "AGENT", who: "agent", name: "Demo Agent" },
  { role: "CHANNEL_PARTNER", who: "partner", name: "Demo Partner" },
  { role: "VIEWER", who: "viewer", name: "Demo Viewer" },
];

export const demoTeamEmail = (slug: string, who: string) =>
  `${who}@${slug.replace(/-demo$/, "")}.example.com`;

export async function seedTeam(db: Db, company: DemoCompany, index: number): Promise<string> {
  const added: string[] = [];
  for (const [n, person] of TEAM.entries()) {
    // Fixed ids, like the other demo people, so re-running finds them.
    const userId = `0a6b1c3e-0000-4000-8000-0000000d${String(index + 1).padStart(2, "0")}${n}${n}`;
    const email = demoTeamEmail(company.slug, person.who);
    const exists = await db.withContext({ actor: "system", userId }, (tx) =>
      tx.user.findUnique({ where: { id: userId } }),
    );
    if (!exists) await createUser(db, { id: userId, email, name: person.name, verified: true });
    await db.withOrg(company.id, async (tx) => {
      if (await tx.membership.findFirst({ where: { userId } })) return;
      const firm =
        person.role === "CHANNEL_PARTNER"
          ? await tx.channelPartnerFirm.findFirst({ orderBy: { createdAt: "asc" } })
          : null;
      await tx.membership.create({
        data: {
          organizationId: company.id,
          userId,
          role: person.role,
          channelPartnerFirmId: firm?.id ?? null,
        },
      });
      if (person.role === "AGENT") {
        const contacts = await tx.contact.findMany({ orderBy: { createdAt: "asc" }, take: 3 });
        const ids = contacts.map((c) => c.id);
        await tx.contact.updateMany({ where: { id: { in: ids } }, data: { ownerUserId: userId } });
        const enquiries = await tx.enquiry.findMany({ where: { contactId: { in: ids } } });
        await tx.enquiry.updateMany({
          where: { id: { in: enquiries.map((e) => e.id) } },
          data: { ownerUserId: userId },
        });
        await tx.deal.updateMany({
          where: { enquiryId: { in: enquiries.map((e) => e.id) } },
          data: { ownerUserId: userId },
        });
      }
      added.push(person.role);
    });
  }
  return added.length ? `added ${added.join(", ")}` : "exists";
}

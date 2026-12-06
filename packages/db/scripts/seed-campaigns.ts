/**
 * Demo campaigns setup (local only): a demo manager who builds campaigns (no password, like
 * the demo owners), two saved audiences, one FINISHED example campaign (built by the manager,
 * approved by the owner, with results) and the six starter journeys, all switched OFF.
 * Nothing here sends: the example campaign's rows are written as already done and no events
 * are emitted. Safe to run again: skips a company that already has audiences.
 */
import type { Db } from "../src/client.ts";
import { installStarterJourneys } from "../src/campaigns/journeys.ts";
import { outboundSettings } from "../src/campaigns/gate.ts";
import { createUser } from "../src/organizations.ts";

interface DemoCompany {
  id: string;
  slug: string;
  owner: { id: string };
}

const DAY = 86_400_000;

export async function seedCampaigns(db: Db, company: DemoCompany, index: number): Promise<string> {
  const orgId = company.id;
  const managerId = `0a6b1c3e-0000-4000-8000-0000000c000${index + 1}`;
  const done = await db.withOrg(orgId, (tx) => tx.audience.count());
  if (done) return "exists";

  const existing = await db.withContext({ actor: "system", userId: managerId }, (tx) =>
    tx.user.findUnique({ where: { id: managerId } }),
  );
  if (!existing) {
    await createUser(db, {
      id: managerId,
      email: `manager@${company.slug.replace(/-demo$/, "")}.example.com`,
      name: index === 0 ? "Asha Demo Manager" : "Bodhi Demo Manager",
      locale: index === 0 ? "en" : "hi",
    });
  }

  return db.withOrg(orgId, async (tx) => {
    if (!(await tx.membership.findFirst({ where: { userId: managerId } }))) {
      await tx.membership.create({
        data: { organizationId: orgId, userId: managerId, role: "MANAGER" },
      });
    }
    await outboundSettings(tx, orgId);
    const journeys = await installStarterJourneys(tx, orgId);

    const everyone = await tx.audience.create({
      data: {
        organizationId: orgId,
        name: index === 0 ? "All buyers (demo)" : "सभी खरीदार (डेमो)",
        kind: "FILTER",
        filter: {},
        createdByUserId: managerId,
      },
    });
    await tx.audience.create({
      data: {
        organizationId: orgId,
        name: index === 0 ? "Hindi speakers (demo)" : "हिंदी बोलने वाले (डेमो)",
        kind: "FILTER",
        filter: { locale: "hi" },
        createdByUserId: managerId,
      },
    });

    // A finished example campaign: built a week ago by the manager, approved by the owner.
    const contacts = await tx.contact.findMany({
      where: { mergedIntoId: null },
      orderBy: { createdAt: "asc" },
      take: 6,
    });
    const start = new Date(Date.now() - 7 * DAY);
    start.setUTCHours(5, 0, 0, 0); // 10:30 India time
    const campaign = await tx.campaign.create({
      data: {
        organizationId: orgId,
        name: index === 0 ? "Site visit reminders (demo)" : "साइट विज़िट रिमाइंडर (डेमो)",
        purpose: "SERVICE",
        serviceReason: "Reminder of a site visit the buyer booked",
        channels: ["EMAIL", "SMS"],
        variants: [
          { key: "A", templateKey: "site_visit_reminder_1d", percent: 50 },
          { key: "B", templateKey: "site_visit_reminder_2h", percent: 50 },
        ],
        audienceId: everyone.id,
        startAt: start,
        perMinute: 20,
        status: "COMPLETED",
        createdByUserId: managerId,
        submittedAt: new Date(start.getTime() - DAY),
        approvedByUserId: company.owner.id,
        approvedAt: new Date(start.getTime() - DAY + 3_600_000),
        launchedAt: new Date(start.getTime() - DAY + 7_200_000),
        finishedAt: new Date(start.getTime() + 3_600_000),
        launchStats: { audienceSize: contacts.length, enrolled: contacts.length },
      },
    });
    for (const [i, c] of contacts.entries()) {
      const skipped = i === contacts.length - 1;
      const at = new Date(start.getTime() + i * 60_000);
      const e = await tx.campaignEnrollment.create({
        data: {
          organizationId: orgId,
          campaignId: campaign.id,
          contactId: c.id,
          status: skipped ? "SKIPPED" : "COMPLETED",
          reason: skipped ? "NO_CONSENT" : null,
          variant: i % 2 ? "B" : "A",
          channel: skipped ? null : "EMAIL",
          locale: c.preferredLocale,
          attempts: skipped ? 0 : 1,
          startedAt: skipped ? null : at,
          finishedAt: at,
        },
      });
      await tx.campaignEnrollmentEvent.create({
        data: {
          organizationId: orgId,
          enrollmentId: e.id,
          campaignId: campaign.id,
          contactId: c.id,
          fromStatus: "SCHEDULED",
          toStatus: e.status,
          reason: e.reason,
          createdAt: at,
        },
      });
      if (!skipped) {
        await tx.outboundTouch.create({
          data: {
            organizationId: orgId,
            contactId: c.id,
            campaignId: campaign.id,
            channel: "EMAIL",
            variant: e.variant,
            locale: e.locale,
            createdAt: at,
          },
        });
      }
    }
    // A draft the manager is still working on: shows how a campaign is built and sent for approval.
    await tx.campaign.create({
      data: {
        organizationId: orgId,
        name: index === 0 ? "New launch offer (draft)" : "नया लॉन्च ऑफ़र (ड्राफ़्ट)",
        purpose: "SERVICE",
        serviceReason: "Reminder of a site visit the buyer booked",
        channels: ["EMAIL"],
        variants: [{ key: "A", templateKey: "site_visit_reminder_1d", percent: 100 }],
        audienceId: everyone.id,
        startAt: new Date(Date.now() + 7 * DAY),
        perMinute: 20,
        status: "DRAFT",
        createdByUserId: managerId,
      },
    });
    return `${journeys} starter journeys (off), 2 audiences, 1 finished example campaign (${contacts.length} contacts), 1 draft`;
  });
}

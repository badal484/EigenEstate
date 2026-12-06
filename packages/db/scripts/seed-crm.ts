/**
 * Fake CRM demo data for one demo company: a project with towers, units, a price list
 * and a payment plan; contacts with consent; enquiries; deals in several stages; a site
 * visit; a task; a listing; and one channel partner firm. FAKE data only: phone numbers
 * are in the fictional +91 90000 xxxxx range and emails use example.com.
 * Skips a company that already has a project, so it is safe to run again.
 */
import type { Locale } from "@eigen/shared";
import type { Db } from "../src/client.ts";
import { createContact } from "../src/crm/contacts.ts";
import { recordConsent } from "../src/crm/consent.ts";
import { createEnquiry } from "../src/crm/enquiries.ts";
import { emitEvent, type EventActor } from "../src/outbox.ts";

interface DemoCompany {
  id: string;
  slug: string;
  city: string;
  defaultLocale: Locale;
  owner: { id: string };
}

const PEOPLE = [
  { name: "Rohan Deshpande", locale: "mr", budget: [60, 85], types: ["BHK2"] },
  { name: "प्रिया शर्मा", locale: "hi", budget: [90, 120], types: ["BHK3"] },
  { name: "Imran Shaikh", locale: "en", budget: [45, 60], types: ["BHK1", "BHK2"] },
  { name: "Lakshmi Iyer", locale: "ta", budget: [110, 150], types: ["BHK3"] },
  { name: "Gurpreet Kaur", locale: "pa", budget: [70, 95], types: ["BHK2"] },
  { name: "Ankit Verma", locale: "hi", budget: [55, 75], types: ["BHK2"] },
] as const;

const LAKH = 1_00_000n * 100n;

export async function seedCrm(db: Db, company: DemoCompany, index: number): Promise<string> {
  const orgId = company.id;
  const actor: EventActor = { type: "USER", userId: company.owner.id };
  return db.withOrg(orgId, async (tx) => {
    if ((await tx.project.count()) > 0) return "exists";

    const isBrokerage = index === 0;
    const project = await tx.project.create({
      data: {
        organizationId: orgId,
        name: isBrokerage ? "Riverside Greens (Demo)" : "Gomti Vihar Residency (Demo)",
        developerName: isBrokerage ? "Fictional Developers Pvt Ltd" : "Bodhi Homes (Demo)",
        reraNumber: isBrokerage ? "P52100000000" : "UPRERAPRJ000000",
        city: company.city,
        locality: isBrokerage ? "Baner" : "Gomti Nagar",
        status: "UNDER_CONSTRUCTION",
        possessionDate: new Date("2028-06-30"),
        amenities: ["Clubhouse", "Swimming pool", "Children's play area"],
        description: {
          en: "Fictional demo project with two towers.",
          hi: "दो टावर वाला काल्पनिक डेमो प्रोजेक्ट।",
        },
        relationship: isBrokerage ? "REPRESENTED" : "OWN",
        mandateStart: isBrokerage ? new Date("2026-01-01") : null,
        mandateEnd: isBrokerage ? new Date("2027-12-31") : null,
        commissionTerms: isBrokerage ? "2% of agreement value (demo)" : null,
      },
    });
    await emitEvent(tx, {
      type: "project.created",
      organizationId: orgId,
      payload: { projectId: project.id },
      actor,
    });
    const unitIds: string[] = [];
    for (const towerName of ["A", "B"]) {
      const tower = await tx.tower.create({
        data: { organizationId: orgId, projectId: project.id, name: towerName, floors: 6 },
      });
      for (let floor = 1; floor <= 6; floor++) {
        for (let n = 1; n <= 2; n++) {
          const unit = await tx.unit.create({
            data: {
              organizationId: orgId,
              projectId: project.id,
              towerId: tower.id,
              unitNumber: `${towerName}-${floor}0${n}`,
              floor,
              unitType: n === 1 ? "BHK2" : "BHK3",
              carpetAreaHundredths: n === 1 ? 68_000 : 95_000,
              facing: n === 1 ? "EAST" : "NORTH_EAST",
              parkingSlots: 1,
              status: floor === 6 && n === 2 ? "NOT_FOR_SALE" : "AVAILABLE",
            },
          });
          unitIds.push(unit.id);
        }
      }
    }
    await tx.priceList.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        version: 1,
        name: "Launch price",
        effectiveFrom: new Date("2026-01-01"),
        baseRateMinorPerSqft: 9_500_00n,
        floorRiseMinorPerSqftPerFloor: 50_00n,
        floorRiseFromFloor: 1,
        plcMinorPerSqft: { NORTH_EAST: "15000" },
        parkingMinorEach: 3_00_000_00n,
        otherCharges: [{ label: "Clubhouse membership", amountMinor: "20000000" }],
        gstRateBps: 500,
      },
    });
    const plan = await tx.paymentPlan.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        name: "Construction-linked plan",
        kind: "CONSTRUCTION_LINKED",
      },
    });
    const milestones = [
      { en: "On booking", hi: "बुकिंग पर", bps: 1_000, rule: "ON_BOOKING" as const },
      { en: "Within 30 days", hi: "30 दिनों में", bps: 1_000, rule: "DAYS_AFTER_BOOKING" as const },
      { en: "On plinth", hi: "प्लिंथ पर", bps: 3_000, rule: "ON_CONSTRUCTION_STAGE" as const },
      { en: "On possession", hi: "पज़ेशन पर", bps: 5_000, rule: "ON_CONSTRUCTION_STAGE" as const },
    ];
    for (const [i, m] of milestones.entries()) {
      await tx.paymentPlanMilestone.create({
        data: {
          organizationId: orgId,
          paymentPlanId: plan.id,
          position: i + 1,
          name: { en: m.en, hi: m.hi },
          percentBps: m.bps,
          dueRule: m.rule,
          dueDays: m.rule === "DAYS_AFTER_BOOKING" ? 30 : null,
          stageName: m.rule === "ON_CONSTRUCTION_STAGE" ? m.en : null,
        },
      });
    }

    const firm = await tx.channelPartnerFirm.create({
      data: {
        organizationId: orgId,
        name: isBrokerage ? "Sahyadri Property Partners (Demo)" : "Awadh Realty Associates (Demo)",
        contactPerson: "Demo Partner",
        email: `partners-${company.slug}@example.com`,
        reraAgentNumber: "A00000000000",
        status: "EMPANELLED",
        commissionTerms: "1.5% of agreement value (demo)",
      },
    });

    const stages = await tx.pipelineStage.findMany({ orderBy: { position: "asc" } });
    const stageByKey = new Map(stages.map((s) => [s.key, s]));
    const dealStages = ["NEW", "QUALIFIED", "SITE_VISIT_SCHEDULED", "NEGOTIATION"];

    for (const [i, person] of PEOPLE.entries()) {
      const phone = `+9190000${String(index * 100 + i + 10).padStart(5, "0")}`;
      const contact = await createContact(
        tx,
        orgId,
        {
          name: person.name,
          phones: [{ e164: phone, isPrimary: true }],
          emails: [{ email: `buyer${i + 1}-${company.slug}@example.com` }],
          types: ["BUYER"],
          preferredLocale: person.locale,
          city: company.city,
          source: i === 4 ? "CHANNEL_PARTNER" : i % 2 ? "WEBSITE_FORM" : "WALK_IN",
          ownerUserId: company.owner.id,
          channelPartnerFirmId: i === 4 ? firm.id : null,
        },
        actor,
      );
      for (const channel of ["CALL", "WHATSAPP"] as const) {
        await recordConsent(
          tx,
          orgId,
          {
            contactId: contact.id,
            channel,
            purpose: "SERVICE",
            status: "GRANTED",
            source: "Demo data",
            evidence: "Fictional consent created by the demo seed",
          },
          actor,
        );
      }
      if (i % 2 === 0) {
        await recordConsent(
          tx,
          orgId,
          {
            contactId: contact.id,
            channel: "WHATSAPP",
            purpose: "MARKETING",
            status: "GRANTED",
            source: "Demo data",
            evidence: "Fictional consent created by the demo seed",
          },
          actor,
        );
      }
      const enquiry = await createEnquiry(
        tx,
        orgId,
        {
          contactId: contact.id,
          purpose: "BUY_SELF_USE",
          source: "OTHER",
          sourceDetail: null,
          ownerUserId: company.owner.id,
          channelPartnerFirmId: i === 4 ? firm.id : null,
          requirement: {
            budgetMinMinor: (BigInt(person.budget[0]) * LAKH).toString(),
            budgetMaxMinor: (BigInt(person.budget[1]) * LAKH).toString(),
            unitTypes: [...person.types],
            cities: [company.city],
            financing: "LOAN",
          },
          projectIds: [project.id],
          listingIds: [],
        },
        actor,
      );
      if (i < dealStages.length) {
        const stage = stageByKey.get(dealStages[i]!) ?? stages[0]!;
        const deal = await tx.deal.create({
          data: {
            organizationId: orgId,
            title: `${person.name} · ${project.name}`,
            enquiryId: enquiry.id,
            unitId: unitIds[i * 2],
            ownerUserId: company.owner.id,
            stageId: stage.id,
            probability: stage.probability,
            valueMinor: BigInt(person.budget[1]) * LAKH,
            contacts: { create: { organizationId: orgId, contactId: contact.id, isMain: true } },
          },
        });
        await emitEvent(tx, {
          type: "deal.created",
          organizationId: orgId,
          payload: { dealId: deal.id, stageId: stage.id },
          actor,
        });
        if (dealStages[i] === "SITE_VISIT_SCHEDULED") {
          // Schedule within today IST so "Site visits this week" (Mon-Sun) always matches the stage.
          const istDate = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
          const endOfIstDay = new Date(`${istDate}T23:30:00+05:30`);
          const scheduledAt = new Date(Math.min(Date.now() + 2 * 3600_000, endOfIstDay.getTime()));
          await tx.siteVisit.create({
            data: {
              organizationId: orgId,
              contactId: contact.id,
              dealId: deal.id,
              enquiryId: enquiry.id,
              projectId: project.id,
              scheduledAt,
              ownerUserId: company.owner.id,
              hostUserId: company.owner.id,
            },
          });
        }
        if (i === 0) {
          await tx.crmTask.create({
            data: {
              organizationId: orgId,
              title: "Call back about the 2 BHK price",
              contactId: contact.id,
              dealId: deal.id,
              ownerUserId: company.owner.id,
              dueDate: new Date(new Date().toISOString().slice(0, 10)),
              priority: "HIGH",
            },
          });
        }
      }
    }

    if (isBrokerage) {
      await tx.listing.create({
        data: {
          organizationId: orgId,
          kind: "RESALE",
          title: "2 BHK resale in Aundh (Demo)",
          city: company.city,
          locality: "Aundh",
          unitType: "BHK2",
          carpetAreaHundredths: 72_000,
          askingPriceMinor: 82n * LAKH,
          furnishing: "SEMI_FURNISHED",
          mandateType: "EXCLUSIVE",
          agentUserId: company.owner.id,
        },
      });
    }
    return "created";
  });
}

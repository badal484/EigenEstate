/**
 * Local demo data: two companies with one owner each, so company isolation can
 * be seen locally. FAKE data only (example.com addresses are reserved for examples).
 * Runs as the app role, through the same code the product uses. Safe to run again.
 *
 * The demo owners have NO password (this repository is public, so no shared
 * credentials). Sign-in is with Google only (ADR 0063): locally, the FAKE Google page
 * (GOOGLE_SIGNIN_PROVIDER=fake) lets you type a demo owner's email to sign in as them.
 */
import { nodeEnvSchema, parseEnv, postgresUrl } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { z } from "zod";
import { createDb } from "../src/client.ts";
import { createOrganizationWithOwner } from "../src/organizations.ts";
import { seedAdvisor } from "./seed-advisor.ts";
import { seedBilling } from "./seed-billing.ts";
import { seedCampaigns } from "./seed-campaigns.ts";
import { seedCrm } from "./seed-crm.ts";
import { seedNotify } from "./seed-notify.ts";
import { seedSupport } from "./seed-support.ts";
import { seedTeam } from "./seed-team.ts";
import { seedVoice } from "./seed-voice.ts";

loadDotEnv();
const env = loadConfigOrExit(() =>
  parseEnv(z.object({ NODE_ENV: nodeEnvSchema, DATABASE_URL: postgresUrl })),
);
if (env.NODE_ENV === "production") {
  console.error("Refusing to seed demo data in production.");
  process.exit(1);
}

const DEMO_COMPANIES = [
  {
    id: "0a6b1c3e-0000-4000-8000-00000000a001",
    name: "Asha Realty (Demo)",
    slug: "asha-realty-demo",
    type: "BROKERAGE" as const,
    city: "Pune",
    state: "MH",
    defaultLocale: "en" as const,
    languages: ["en" as const, "mr" as const, "hi" as const],
    owner: {
      id: "0a6b1c3e-0000-4000-8000-0000000a0001",
      email: "owner@asha-realty.example.com",
      name: "Asha Demo Owner",
    },
  },
  {
    id: "0a6b1c3e-0000-4000-8000-00000000b002",
    name: "Bodhi Homes (Demo)",
    slug: "bodhi-homes-demo",
    type: "DEVELOPER" as const,
    city: "Lucknow",
    state: "UP",
    defaultLocale: "hi" as const,
    languages: ["hi" as const, "en" as const],
    owner: {
      id: "0a6b1c3e-0000-4000-8000-0000000b0002",
      email: "owner@bodhi-homes.example.com",
      name: "Bodhi Demo Owner",
    },
  },
];

const PLATFORM_MARKETING_COMPANY = {
  id: "0a6b1c3e-0000-4000-8000-00000000e001",
  name: "Eigen Estate",
  slug: "eigen-estate",
  type: "BROKERAGE" as const,
  city: "Mumbai",
  state: "MH",
  defaultLocale: "en" as const,
  languages: ["en" as const, "hi" as const],
  owner: {
    id: "0a6b1c3e-0000-4000-8000-0000000e0001",
    email: "team@eigenestate.example.com",
    name: "Eigen Estate Team",
  },
};

const db = createDb({ url: env.DATABASE_URL });
try {
  for (const company of [...DEMO_COMPANIES, PLATFORM_MARKETING_COMPANY]) {
    const exists = await db.withOrg(company.id, (tx) =>
      tx.organization.findUnique({ where: { id: company.id } }),
    );
    if (exists) {
      console.log(`exists   ${company.name} (${company.slug})`);
      continue;
    }
    await createOrganizationWithOwner(db, company);
    console.log(`created  ${company.name} (${company.slug}), owner ${company.owner.email}`);
  }
  // Fake CRM data (projects, units, contacts, enquiries, deals, a partner firm).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`crm      ${company.slug}: ${await seedCrm(db, company, i)}`);
  }
  // Starter message templates and simulated channels (nothing really leaves).
  for (const company of DEMO_COMPANIES) {
    console.log(`messages ${company.slug}: ${await seedNotify(db, company)}`);
  }
  // Voice settings, test numbers and example calls (nothing dials).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`voice    ${company.slug}: ${await seedVoice(db, company, i)}`);
  }
  // One finished website chat with the AI advisor (nothing is sent).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`advisor  ${company.slug}: ${await seedAdvisor(db, company, i)}`);
  }
  // Audiences, a finished example campaign and the starter journeys (all off; nothing sends).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`campaign ${company.slug}: ${await seedCampaigns(db, company, i)}`);
  }
  // A plan, a paid top-up, two invoices, a credit note and some usage (FAKE payments only).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`billing  ${company.slug}: ${await seedBilling(db, company, i)}`);
  }
  // Support tickets, buyer service requests, snags and dashboard numbers.
  for (const company of DEMO_COMPANIES) {
    console.log(`support  ${company.slug}: ${await seedSupport(db, company)}`);
  }
  // One person for every other role (admin, agent, channel partner, viewer).
  for (const [i, company] of DEMO_COMPANIES.entries()) {
    console.log(`team     ${company.slug}: ${await seedTeam(db, company, i)}`);
  }
  // Show isolation: each company sees only itself.
  for (const company of DEMO_COMPANIES) {
    const visible = await db.withOrg(company.id, (tx) => tx.organization.count());
    console.log(`inside ${company.slug}: sees ${visible} organization(s)`);
  }
  console.log(`outside any company: sees ${await db.prisma.organization.count()} organization(s)`);
} finally {
  await db.disconnect();
}

/**
 * Local only: creates one more demo company, with the same FAKE sample data as `pnpm db:seed`
 * (projects, units, contacts, deals, templates, voice, campaigns, billing, support), owned by
 * the email you give. Sign in with Google (or the FAKE Google page) as that email to open it.
 *
 *   pnpm demo:company --email you@example.com --name "Your Name" [--company "Demo Realty"]
 *
 * The email is written only to your local database, never to the repository.
 */
import { parseArgs } from "node:util";
import { emailSchema, nodeEnvSchema, parseEnv, postgresUrl } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createDb } from "../src/client.ts";
import { lookupUserIdByEmail } from "../src/lookups.ts";
import { createOrganizationForUser, createUser } from "../src/organizations.ts";
import { seedBilling } from "./seed-billing.ts";
import { seedCampaigns } from "./seed-campaigns.ts";
import { seedCrm } from "./seed-crm.ts";
import { seedNotify } from "./seed-notify.ts";
import { seedSupport } from "./seed-support.ts";
import { seedVoice } from "./seed-voice.ts";

loadDotEnv();
const env = loadConfigOrExit(() =>
  parseEnv(z.object({ NODE_ENV: nodeEnvSchema, DATABASE_URL: postgresUrl })),
);
if (env.NODE_ENV === "production") {
  console.error("Refusing to create demo data in production.");
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    company: { type: "string", default: "Demo Realty" },
  },
});
const email = emailSchema.safeParse(values.email);
if (!email.success || !values.name) {
  console.error('Usage: pnpm demo:company --email you@example.com --name "Your Name"');
  process.exit(1);
}

/** Index 2 keeps the sample phone numbers apart from the two seeded demo companies. */
const SAMPLE_INDEX = 2;
const suffix = randomUUID().slice(0, 6);
const db = createDb({ url: env.DATABASE_URL });
try {
  let ownerId = await lookupUserIdByEmail(db, email.data);
  if (!ownerId) {
    ownerId = (await createUser(db, { email: email.data, name: values.name, verified: true })).id;
  }
  const company = {
    id: randomUUID(),
    name: `${values.company} (Demo)`,
    slug: `demo-${suffix}-demo`,
    type: "BROKERAGE" as const,
    city: "Pune",
    state: "MH",
    defaultLocale: "en" as const,
    languages: ["en" as const, "hi" as const, "mr" as const],
    owner: { id: ownerId },
  };
  await createOrganizationForUser(db, { ...company, ownerUserId: ownerId });
  console.log(`created  ${company.name}, owner ${email.data}`);
  console.log(`crm      ${await seedCrm(db, company, SAMPLE_INDEX)}`);
  console.log(`messages ${await seedNotify(db, company)}`);
  console.log(`voice    ${await seedVoice(db, company, SAMPLE_INDEX)}`);
  console.log(`campaign ${await seedCampaigns(db, company, SAMPLE_INDEX)}`);
  console.log(`billing  ${await seedBilling(db, company, SAMPLE_INDEX)}`);
  console.log(`support  ${await seedSupport(db, company)}`);
  console.log("Done. Sign in with Google as that email.");
} finally {
  await db.disconnect();
}

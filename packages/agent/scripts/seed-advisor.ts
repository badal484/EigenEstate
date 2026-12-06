/**
 * Demo AI advisor setup (local only), run after `@eigen/db` seed by `pnpm db:seed`:
 * advisor settings, FAQs, automatic project knowledge, visit slots and a website key for
 * localhost, for both demo companies. Knowledge is indexed at once with the FAKE embeddings,
 * so search works without any key. Lives here (not in @eigen/db) because indexing is advisor
 * code. FAKE data only. Safe to run again.
 */
import { createDb, emitEvent, SYSTEM_ACTOR } from "@eigen/db";
import { nodeEnvSchema, parseEnv, postgresUrl } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { z } from "zod";
import { createFakeEmbeddings } from "../src/embeddings/index.ts";
import { indexKnowledgeSource, refreshProjectKnowledge } from "../src/knowledge/index.ts";

loadDotEnv();
const env = loadConfigOrExit(() =>
  parseEnv(z.object({ NODE_ENV: nodeEnvSchema, DATABASE_URL: postgresUrl })),
);
if (env.NODE_ENV === "production") {
  console.error("Refusing to seed demo data in production.");
  process.exit(1);
}

type Faq = { question: string; answer: string; locale: "en" | "hi" | "mr"; tags: string[] };

const COMMON_FAQS: Faq[] = [
  {
    question: "Do you charge brokerage to buyers?",
    answer:
      "No. Buyers pay no brokerage on new projects we represent. Resale deals are discussed with the team.",
    locale: "en",
    tags: ["brokerage"],
  },
  {
    question: "Which documents do I need to book a flat?",
    answer:
      "A PAN card, an address proof and a passport-size photo. Please share documents only with the sales team, never in chat.",
    locale: "en",
    tags: ["booking", "documents"],
  },
  {
    question: "Can I get a home loan?",
    answer:
      "Yes. Our projects are approved by the major banks. The team can connect you with a loan officer; the bank decides the loan amount.",
    locale: "en",
    tags: ["loan"],
  },
  {
    question: "Is a site visit free?",
    answer:
      "Yes, site visits are free. You can book a slot with the advisor and a team member will show you around.",
    locale: "en",
    tags: ["visit"],
  },
  {
    question: "क्या फ्लैट बुक करने के लिए होम लोन मिल सकता है?",
    answer:
      "हाँ। हमारे प्रोजेक्ट बड़े बैंकों से स्वीकृत हैं। टीम आपको लोन अधिकारी से मिलवा सकती है; लोन की राशि बैंक तय करता है।",
    locale: "hi",
    tags: ["loan"],
  },
  {
    question: "क्या साइट विज़िट मुफ़्त है?",
    answer: "हाँ, साइट विज़िट मुफ़्त है। आप सलाहकार के साथ स्लॉट बुक कर सकते हैं।",
    locale: "hi",
    tags: ["visit"],
  },
  {
    question: "साइट व्हिजिट मोफत आहे का?",
    answer: "होय, साइट व्हिजिट मोफत आहे. तुम्ही सल्लागारासोबत वेळ बुक करू शकता.",
    locale: "mr",
    tags: ["visit"],
  },
];

const COMPANIES = [
  {
    id: "0a6b1c3e-0000-4000-8000-00000000a001",
    slug: "asha-realty-demo",
    advisorName: "Asha",
    siteKey: "sk_demo_asha_realty_localhost",
    // One company replies by itself, the other writes drafts, so both modes can be tried.
    mode: "AI_REPLIES" as const,
    languages: ["en", "hi", "mr"],
    color: "#4f46e5",
  },
  {
    id: "0a6b1c3e-0000-4000-8000-00000000b002",
    slug: "bodhi-homes-demo",
    advisorName: "Bodhi",
    siteKey: "sk_demo_bodhi_homes_localhost",
    mode: "AI_DRAFTS" as const,
    languages: ["hi", "en"],
    color: "#0f766e",
  },
  {
    id: "0a6b1c3e-0000-4000-8000-00000000e001",
    slug: "eigen-estate",
    advisorName: "Eigen Advisor",
    siteKey: "sk_eigen_estate_site_localhost",
    mode: "AI_REPLIES" as const,
    languages: ["en", "hi"],
    color: "#0d9488",
  },
];

const SITE_FAQS: Array<{ question: string; answer: string; locale: string; tags: string[] }> = [
  {
    question: "What does Eigen Estate do?",
    answer:
      "Eigen Estate is a multi-tenant B2B SaaS platform for Indian real estate brokerages, channel partners, and developers. It combines an AI Property Advisor (across voice calls, WhatsApp, and web chat in 11 Indian languages), a Real Estate CRM, Document Intelligence, Automated Campaigns, Billing, and a Buyer Service Desk — all isolated per company at the database level.",
    locale: "en",
    tags: ["overview"],
  },
  {
    question: "Which languages does Eigen Estate support?",
    answer:
      "The AI Property Advisor supports 11 Indian languages for voice and chat: English, Hindi, Marathi, Gujarati, Tamil, Telugu, Kannada, Bengali, Malayalam, Punjabi, and Odia. The web app is complete in English and Hindi, with core strings translated across the other 9 regional languages.",
    locale: "en",
    tags: ["languages"],
  },
  {
    question: "How does Eigen Estate protect company data and buyer privacy?",
    answer:
      "Every company's data is isolated using PostgreSQL Row-Level Security (FORCE ROW LEVEL SECURITY). Credentials are encrypted with AWS KMS (Mumbai region, ap-south-1), Aadhaar numbers are masked locally before any AI model sees document text, calling hours are enforced between 09:00 and 21:00 IST, and consent is recorded per channel and purpose.",
    locale: "en",
    tags: ["security", "privacy"],
  },
  {
    question: "What is Document Intelligence?",
    answer:
      "Document Intelligence runs a fail-closed pipeline: virus scan, company-key encryption, local Aadhaar and QR masking, OCR and extraction where every value requires an exact page quote, and human confirmation before creating payment or registration deadlines.",
    locale: "en",
    tags: ["documents"],
  },
  {
    question: "Does Eigen Estate have a free trial and how does pricing work?",
    answer:
      "Every new company starts with a 14-day free trial and ₹500 in message wallet credit (no card required). Paid plans are Starter and Growth, plus custom Enterprise plans. GST is charged extra as applicable.",
    locale: "en",
    tags: ["pricing"],
  },
  {
    question: "Eigen Estate क्या करता है?",
    answer:
      "Eigen Estate भारतीय रियल एस्टेट ब्रोकरेज, चैनल पार्टनर्स और डेवलपर्स के लिए एक B2B SaaS प्लेटफ़ॉर्म है। इसमें 11 भारतीय भाषाओं में AI प्रॉपर्टी एडवाइज़र (कॉल, WhatsApp और वेब चैट), रियल एस्टेट CRM, डॉक्यूमेंट इंटेलिजेंस, ऑटोमेटेड कैंपेन और सर्विस डेस्क शामिल हैं।",
    locale: "hi",
    tags: ["overview"],
  },
];

const db = createDb({ url: env.DATABASE_URL });
const embeddings = createFakeEmbeddings();
try {
  for (const company of COMPANIES) {
    const exists = await db.withOrg(company.id, (tx) =>
      tx.organization.findUnique({ where: { id: company.id } }),
    );
    if (!exists) {
      console.log(`advisor  ${company.slug}: company missing, run the db seed first`);
      continue;
    }
    const sourceIds = await db.withOrg(company.id, async (tx) => {
      const key =
        (await tx.leadCaptureKey.findFirst({ where: { siteKey: company.siteKey } })) ??
        (await tx.leadCaptureKey.create({
          data: {
            organizationId: company.id,
            siteKey: company.siteKey,
            name: "Local test page",
            allowedDomains: ["localhost", "127.0.0.1"],
            consentText:
              company.slug === "eigen-estate"
                ? {
                    en: "I agree to be contacted by Eigen Estate about a product demo and onboarding on phone, WhatsApp, SMS, and email.",
                    hi: "मैं प्रोडक्ट डेमो और ऑनबोर्डिंग के बारे में Eigen Estate द्वारा फ़ोन, WhatsApp, SMS और ईमेल पर संपर्क किए जाने से सहमत हूँ।",
                  }
                : {
                    en: "I agree to be contacted about properties on WhatsApp, SMS, email and calls.",
                    hi: "मैं प्रॉपर्टी के बारे में WhatsApp, SMS, ईमेल और कॉल से संपर्क के लिए सहमत हूँ।",
                  },
            consentVersion: company.slug === "eigen-estate" ? "2026-12-06-v1" : "demo-1",
          },
        }));
      await tx.advisorSettings.upsert({
        where: { organizationId: company.id },
        create: {
          organizationId: company.id,
          advisorName: company.advisorName,
          languages: company.languages,
          whatsappMode: company.mode,
          webChatMode: company.mode,
          widgetColor: company.color,
          widgetSiteKeyId: key.id,
          monthlyBudgetMinor: 500_000n, // ₹5,000
          ...(company.slug === "eigen-estate"
            ? {
                workingDays: [0, 1, 2, 3, 4, 5, 6],
                workStartMinute: 0,
                workEndMinute: 1440,
              }
            : {}),
        },
        update:
          company.slug === "eigen-estate"
            ? {
                workingDays: [0, 1, 2, 3, 4, 5, 6],
                workStartMinute: 0,
                workEndMinute: 1440,
              }
            : {},
      });
      const ids: string[] = [];
      const faqsToSeed = company.slug === "eigen-estate" ? SITE_FAQS : COMMON_FAQS;
      for (const faq of faqsToSeed) {
        const existing = await tx.knowledgeSource.findFirst({
          where: { kind: "FAQ", question: faq.question },
        });
        const s =
          existing ??
          (await tx.knowledgeSource.create({
            data: {
              organizationId: company.id,
              kind: "FAQ",
              title: faq.question,
              question: faq.question,
              answer: faq.answer,
              locale: faq.locale,
              tags: faq.tags,
              shareable: true,
            },
          }));
        if (!existing)
          await emitEvent(tx, {
            type: "knowledge.source_created",
            organizationId: company.id,
            payload: { sourceId: s.id, kind: "FAQ" },
            actor: SYSTEM_ACTOR,
          });
        ids.push(s.id);
      }
      for (const project of await tx.project.findMany({ select: { id: true } })) {
        const s = await refreshProjectKnowledge(tx, company.id, project.id);
        if (s) ids.push(s.id);
        await tx.projectVisitSlots.upsert({
          where: { projectId: project.id },
          create: {
            organizationId: company.id,
            projectId: project.id,
            days: [1, 2, 3, 4, 5, 6, 0],
            startMinute: 600,
            endMinute: 1080,
            slotMinutes: 60,
            maxPerSlot: 2,
          },
          update: {},
        });
      }
      return ids;
    });
    const outcomes: Record<string, number> = {};
    for (const id of sourceIds) {
      const outcome = await indexKnowledgeSource(db, company.id, id, {
        embeddings,
        loadFile: () => Promise.reject(new Error("no files in the demo")),
      });
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    }
    console.log(
      `advisor  ${company.slug}: ${company.mode}, site key ${company.siteKey} (localhost), knowledge ${JSON.stringify(outcomes)}`,
    );
  }
} finally {
  await db.disconnect();
}

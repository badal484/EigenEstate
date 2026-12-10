import { SUPPORTED_LOCALES, type Locale } from "@eigen/shared";

export const SITE_URL = (import.meta.env.PUBLIC_SITE_URL || "https://eigenestate.com").replace(
  /\/$/,
  "",
);
export const APP_URL = (
  import.meta.env.PUBLIC_APP_URL ||
  (import.meta.env.DEV ? "http://localhost:5173" : "https://eigenestate.com")
).replace(/\/$/, "");
// Empty string in dev/E2E so requests go to same-origin /api (proxied to API_PROXY_TARGET).
export const API_URL = (import.meta.env.PUBLIC_API_URL || "").replace(/\/$/, "");
export const SITE_KEY = import.meta.env.PUBLIC_SITE_KEY || "sk_eigen_estate_site_localhost";
// Optional cookie-less analytics script (off by default).
export const ANALYTICS_SCRIPT_URL = import.meta.env.PUBLIC_ANALYTICS_SCRIPT_URL || "";

export const CONSENT_VERSION = "2026-12-06-v1";
export const CONSENT_TEXT: Record<"en" | "hi", string> = {
  en: "I agree to be contacted by Eigen Estate about a product demo and onboarding on phone, WhatsApp, SMS, and email.",
  hi: "मैं प्रोडक्ट डेमो और ऑनबोर्डिंग के बारे में Eigen Estate द्वारा फ़ोन, WhatsApp, SMS और ईमेल पर संपर्क किए जाने से सहमत हूँ।",
};

export type PriceDisplayMode = "from" | "hidden";

export interface PricingPlan {
  code: "STARTER" | "GROWTH" | "ENTERPRISE";
  name: Record<"en" | "hi", string>;
  tagline: Record<"en" | "hi", string>;
  monthlyInr: number | null;
  yearlyInr: number | null;
  includedSeats: number | null;
  extraSeatInr: number | null;
  allowances: {
    aiTurns: string;
    voiceMinutes: string;
    documentPages: string;
    campaignSends: string;
  };
  features: Record<"en" | "hi", string[]>;
  highlighted?: boolean;
  customPricing?: boolean;
}

/**
 * Single configurable source of truth for public pricing.
 * Placeholder prices match the starting catalogue in
 * packages/db/prisma/migrations/20261216000000_billing/migration.sql (GST extra).
 * Update these numbers before launch.
 */
export const PRICING_CONFIG = {
  /** Owner-approved prices (plan version 2, ADR 0080); they match billing_plans. */
  isPlaceholder: false,
  /**
   * "from": show starting monthly prices ("From ₹2,999 / month", "From ₹9,999 / month", "Custom").
   * "hidden": hide all amounts and show "Talk to us" on every card (ADR 0081).
   */
  priceDisplay: "from" as PriceDisplayMode,
  gstRatePercent: 18,
  /** No free trial for now (ADR 0075): a company chooses a plan and pays before it starts. */
  freeTrial: false,
  plans: [
    {
      code: "STARTER",
      name: { en: "Starter", hi: "स्टार्टर" },
      tagline: {
        en: "For small brokerages & channel partner teams",
        hi: "छोटे ब्रोकरेज और चैनल पार्टनर टीमों के लिए",
      },
      monthlyInr: 2999,
      yearlyInr: 29990,
      includedSeats: 3,
      extraSeatInr: 799,
      allowances: {
        aiTurns: "2,000",
        voiceMinutes: "Pay as you go (₹9/min)",
        documentPages: "1,000",
        campaignSends: "5,000",
      },
      features: {
        en: [
          "AI Property Advisor in 11 languages (WhatsApp & Web Chat)",
          "Real Estate CRM & Inventory",
          "Campaigns & Follow-up Journeys",
          "Document Intelligence (1,000 pages/mo)",
          "AI voice calls pay as you go (₹9/min from your wallet)",
          "18% GST extra as applicable",
        ],
        hi: [
          "AI प्रॉपर्टी एडवाइज़र (WhatsApp और वेब चैट)",
          "रियल एस्टेट CRM और इन्वेंटरी",
          "कैंपेन और फॉलो-अप जर्नी",
          "डॉक्यूमेंट इंटेलिजेंस (1,000 पेज/माह)",
          "AI वॉइस कॉल वॉलेट से, जितना उपयोग उतना भुगतान",
          "नियमानुसार 18% GST अतिरिक्त",
        ],
      },
    },
    {
      code: "GROWTH",
      name: { en: "Growth", hi: "ग्रोथ" },
      tagline: {
        en: "For growing brokerages & mid-size channel partners",
        hi: "बढ़ते ब्रोकरेज और मध्यम चैनल पार्टनर्स के लिए",
      },
      monthlyInr: 9999,
      yearlyInr: 99990,
      includedSeats: 10,
      extraSeatInr: 699,
      highlighted: true,
      allowances: {
        aiTurns: "10,000",
        voiceMinutes: "500 (then ₹7/min)",
        documentPages: "5,000",
        campaignSends: "30,000",
      },
      features: {
        en: [
          "Everything in Starter, plus AI Voice Calls (11 languages)",
          "Channel Partner Brokerage Tracker & Evidence Packs",
          "10 seats included (extra ₹699/seat)",
          "500 AI call minutes a month, then ₹7 a minute from your wallet",
          "18% GST extra as applicable",
        ],
        hi: [
          "स्टार्टर की सभी सुविधाएँ + AI वॉइस कॉल (11 भाषाएँ)",
          "चैनल पार्टनर ब्रोकरेज ट्रैकर और एविडेंस पैक",
          "10 सीटें शामिल (अतिरिक्त ₹699/सीट)",
          "हर महीने 500 AI कॉल मिनट, उसके बाद वॉलेट से ₹7 प्रति मिनट",
          "नियमानुसार 18% GST अतिरिक्त",
        ],
      },
    },
    {
      code: "ENTERPRISE",
      name: { en: "Enterprise", hi: "एंटरप्राइज़" },
      tagline: {
        en: "For real estate developers & multi-city teams",
        hi: "रियल एस्टेट डेवलपर्स और मल्टी-सिटी टीमों के लिए",
      },
      monthlyInr: null,
      yearlyInr: null,
      includedSeats: null,
      extraSeatInr: null,
      customPricing: true,
      allowances: {
        aiTurns: "50,000+",
        voiceMinutes: "3,000+",
        documentPages: "25,000+",
        campaignSends: "1,50,000+",
      },
      features: {
        en: [
          "Everything in Growth, plus Buyer Service Desk & Snag Lists",
          "30+ seats with custom volume allowances",
          "Onboarding and setup with our team",
          "Support access controls & custom SLA options",
          "18% GST extra as applicable",
        ],
        hi: [
          "ग्रोथ की सभी सुविधाएँ + बायर सर्विस डेस्क और स्नैग लिस्ट",
          "30+ सीटें और कस्टम उपयोग सीमा",
          "समर्पित ऑनबोर्डिंग और सपोर्ट एक्सेस कंट्रोल",
          "कस्टम इंटीग्रेशन और SLA विकल्प",
          "नियमानुसार 18% GST अतिरिक्त",
        ],
      },
    },
  ] satisfies PricingPlan[],
};

export const SITE_LOCALES = ["en"] as const;
export type SiteLocale = (typeof SITE_LOCALES)[number];

export interface LanguageEntry {
  code: Locale;
  name: string;
  nativeName: string;
  siteAvailable: boolean;
}

export const LANGUAGE_LIST: LanguageEntry[] = SUPPORTED_LOCALES.map((l) => ({
  code: l.code,
  name: l.englishName,
  nativeName: l.nativeName,
  siteAvailable: l.code === "en" || l.code === "hi",
}));

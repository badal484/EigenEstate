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
  /** Owner-approved prices (plan version 3, ADR 0094); they match billing_plans. */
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
      monthlyInr: 3999,
      yearlyInr: 39990,
      includedSeats: 3,
      extraSeatInr: 799,
      allowances: {
        aiTurns: "200 (then ₹12 each)",
        voiceMinutes: "Pay as you go (₹11/min)",
        documentPages: "200 (then ₹2 each)",
        campaignSends: "1,000 (then ₹0.40 each)",
      },
      features: {
        en: [
          "AI Property Advisor on WhatsApp & Web Chat in 11 languages",
          "Real Estate CRM: leads, contacts, deals, projects & inventory",
          "Site visits, callbacks and bookings",
          "AI voice calls that take each buyer's requirement (₹11 per answered minute from your wallet)",
          "Campaigns & follow-up journeys",
          "Document Intelligence with Aadhaar masking",
          "3 team members included (extra ₹799 each)",
          "Your own phone number for AI calls: ₹749 a month",
          "18% GST extra as applicable",
        ],
        hi: [
          "WhatsApp और वेब चैट पर AI प्रॉपर्टी एडवाइज़र, 11 भाषाओं में",
          "रियल एस्टेट CRM: लीड, संपर्क, डील, प्रोजेक्ट और इन्वेंटरी",
          "साइट विज़िट, कॉलबैक और बुकिंग",
          "AI वॉइस कॉल जो हर खरीदार की ज़रूरत लेती है (वॉलेट से ₹11 प्रति उत्तरित मिनट)",
          "कैंपेन और फॉलो-अप जर्नी",
          "आधार मास्किंग के साथ डॉक्यूमेंट इंटेलिजेंस",
          "3 टीम सदस्य शामिल (अतिरिक्त ₹799 प्रति सदस्य)",
          "AI कॉल के लिए आपका अपना फ़ोन नंबर: ₹749 प्रति माह",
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
      monthlyInr: 14999,
      yearlyInr: 149990,
      includedSeats: 10,
      extraSeatInr: 699,
      highlighted: true,
      allowances: {
        aiTurns: "500 (then ₹11 each)",
        voiceMinutes: "400 (then ₹10/min)",
        documentPages: "1,000 (then ₹2 each)",
        campaignSends: "5,000 (then ₹0.40 each)",
      },
      features: {
        en: [
          "Everything in Starter",
          "400 AI call minutes a month included, then ₹10 per answered minute",
          "Channel Partner Brokerage Tracker & Evidence Packs",
          "10 team members included (extra ₹699 each)",
          "1 phone number for AI calls included (extra ₹749 a month)",
          "18% GST extra as applicable",
        ],
        hi: [
          "स्टार्टर की सभी सुविधाएँ",
          "हर महीने 400 AI कॉल मिनट शामिल, उसके बाद ₹10 प्रति उत्तरित मिनट",
          "चैनल पार्टनर ब्रोकरेज ट्रैकर और एविडेंस पैक",
          "10 टीम सदस्य शामिल (अतिरिक्त ₹699 प्रति सदस्य)",
          "AI कॉल के लिए 1 फ़ोन नंबर शामिल (अतिरिक्त ₹749 प्रति माह)",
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
      monthlyInr: 44999,
      yearlyInr: 449990,
      includedSeats: 30,
      extraSeatInr: 599,
      allowances: {
        aiTurns: "1,500 (then ₹10 each)",
        voiceMinutes: "1,200 (then ₹9/min)",
        documentPages: "3,000 (then ₹2 each)",
        campaignSends: "15,000 (then ₹0.30 each)",
      },
      features: {
        en: [
          "Everything in Growth, plus Buyer Service Desk & Snag Lists",
          "1,200 AI call minutes a month included, then ₹9 per answered minute",
          "30 team members included (extra ₹599 each)",
          "1 phone number for AI calls included (extra ₹749 a month)",
          "Onboarding and setup with our team",
          "Support access controls & custom SLA options",
          "18% GST extra as applicable",
        ],
        hi: [
          "ग्रोथ की सभी सुविधाएँ + बायर सर्विस डेस्क और स्नैग लिस्ट",
          "हर महीने 1,200 AI कॉल मिनट शामिल, उसके बाद ₹9 प्रति उत्तरित मिनट",
          "30 टीम सदस्य शामिल (अतिरिक्त ₹599 प्रति सदस्य)",
          "AI कॉल के लिए 1 फ़ोन नंबर शामिल (अतिरिक्त ₹749 प्रति माह)",
          "हमारी टीम के साथ ऑनबोर्डिंग और सेटअप",
          "सपोर्ट एक्सेस कंट्रोल और कस्टम SLA विकल्प",
          "नियमानुसार 18% GST अतिरिक्त",
        ],
      },
    },
  ] satisfies PricingPlan[] as PricingPlan[],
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

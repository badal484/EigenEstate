/**
 * Billing messages to the company's billing people (OWNER and billing.view), sent through the
 * hub with purpose ACCOUNT. English and Hindi; other languages fall back to English.
 * Values are already formatted (amounts like ₹11,799.00, dates like 6 Dec 2026).
 */
export const BILLING_TEXT_KEYS = [
  "invoice_issued",
  "payment_reminder",
  "payment_received",
  "payment_failed",
  "account_restricted",
  "account_restored",
  "wallet_low",
  "wallet_empty",
  "usage_80",
  "usage_100",
  "entitlement_blocked",
] as const;
export type BillingTextKey = (typeof BILLING_TEXT_KEYS)[number];

type Vars = Record<string, string>;
type Text = { subject: (v: Vars) => string; body: (v: Vars) => string };

const EN: Record<BillingTextKey, Text> = {
  invoice_issued: {
    subject: (v) => `Invoice ${v.number} for ${v.amount}`,
    body: (v) =>
      `Your invoice ${v.number} for ${v.amount} is ready (due ${v.due}). Open it, download the PDF or pay it here: ${v.link}`,
  },
  payment_reminder: {
    subject: (v) => `Reminder: invoice ${v.number} is overdue`,
    body: (v) =>
      `Invoice ${v.number} for ${v.amount} was due on ${v.due}. Please pay it by ${v.graceEnds} to keep campaigns, AI calls and document reading running: ${v.link}`,
  },
  payment_received: {
    subject: (v) => `Payment received: ${v.amount}`,
    body: (v) => `Thank you. We received ${v.amount}. ${v.detail}`,
  },
  payment_failed: {
    subject: () => "A payment did not go through",
    body: (v) => `A payment of ${v.amount} did not go through. You can try again here: ${v.link}`,
  },
  account_restricted: {
    subject: () => "Your account is restricted",
    body: (v) =>
      `${v.reason} Campaigns, AI calls and new document reading are paused. Your team can still see and export everything and reply to customers. Pay here to restore everything at once: ${v.link}`,
  },
  account_restored: {
    subject: () => "Your account is fully active again",
    body: () => "Thank you. Everything is running again.",
  },
  wallet_low: {
    subject: (v) => `Wallet balance is low: ${v.balance}`,
    body: (v) =>
      `Your wallet (message and call costs) has ${v.balance} left. Top it up to keep marketing and campaigns running: ${v.link}`,
  },
  wallet_empty: {
    subject: () => "Your wallet is empty",
    body: (v) =>
      `Your wallet has ${v.balance}. Marketing messages and campaigns are paused; one-to-one service messages continue on a small grace credit. Top up here: ${v.link}`,
  },
  usage_80: {
    subject: (v) => `${v.meter}: 80% of this month's allowance used`,
    body: (v) => `${v.used} of ${v.allowance} used this month. See your usage: ${v.link}`,
  },
  usage_100: {
    subject: (v) => `${v.meter}: this month's allowance is used up`,
    body: (v) =>
      `${v.used} of ${v.allowance} used this month. ${v.detail} See your usage: ${v.link}`,
  },
  entitlement_blocked: {
    subject: (v) => `Paused by billing: ${v.action}`,
    body: (v) => `${v.reason} See billing: ${v.link}`,
  },
};

const HI: Record<BillingTextKey, Text> = {
  invoice_issued: {
    subject: (v) => `इनवॉइस ${v.number}: ${v.amount}`,
    body: (v) =>
      `आपका इनवॉइस ${v.number} (${v.amount}) तैयार है (देय तिथि ${v.due})। इसे खोलें, PDF डाउनलोड करें या भुगतान करें: ${v.link}`,
  },
  payment_reminder: {
    subject: (v) => `याद दिलाना: इनवॉइस ${v.number} का भुगतान बाकी है`,
    body: (v) =>
      `इनवॉइस ${v.number} (${v.amount}) ${v.due} को देय था। कैंपेन, AI कॉल और दस्तावेज़ पढ़ना चालू रखने के लिए ${v.graceEnds} तक भुगतान करें: ${v.link}`,
  },
  payment_received: {
    subject: (v) => `भुगतान मिला: ${v.amount}`,
    body: (v) => `धन्यवाद। हमें ${v.amount} मिल गए। ${v.detail}`,
  },
  payment_failed: {
    subject: () => "एक भुगतान पूरा नहीं हुआ",
    body: (v) => `${v.amount} का भुगतान पूरा नहीं हुआ। आप यहाँ फिर से कोशिश कर सकते हैं: ${v.link}`,
  },
  account_restricted: {
    subject: () => "आपका खाता सीमित है",
    body: (v) =>
      `${v.reason} कैंपेन, AI कॉल और नए दस्तावेज़ पढ़ना रुके हुए हैं। आपकी टीम सब कुछ देख और एक्सपोर्ट कर सकती है और ग्राहकों को जवाब दे सकती है। सब कुछ तुरंत चालू करने के लिए भुगतान करें: ${v.link}`,
  },
  account_restored: {
    subject: () => "आपका खाता फिर से पूरी तरह चालू है",
    body: () => "धन्यवाद। सब कुछ फिर से चल रहा है।",
  },
  wallet_low: {
    subject: (v) => `वॉलेट बैलेंस कम है: ${v.balance}`,
    body: (v) =>
      `आपके वॉलेट (मैसेज और कॉल का खर्च) में ${v.balance} बचे हैं। मार्केटिंग और कैंपेन चालू रखने के लिए टॉप-अप करें: ${v.link}`,
  },
  wallet_empty: {
    subject: () => "आपका वॉलेट खाली है",
    body: (v) =>
      `आपके वॉलेट में ${v.balance} हैं। मार्केटिंग मैसेज और कैंपेन रुके हुए हैं; ग्राहकों को सर्विस मैसेज थोड़े ग्रेस क्रेडिट पर जारी हैं। यहाँ टॉप-अप करें: ${v.link}`,
  },
  usage_80: {
    subject: (v) => `${v.meter}: इस महीने की सीमा का 80% इस्तेमाल हुआ`,
    body: (v) => `इस महीने ${v.allowance} में से ${v.used} इस्तेमाल हुए। अपना उपयोग देखें: ${v.link}`,
  },
  usage_100: {
    subject: (v) => `${v.meter}: इस महीने की सीमा पूरी हो गई`,
    body: (v) =>
      `इस महीने ${v.allowance} में से ${v.used} इस्तेमाल हुए। ${v.detail} अपना उपयोग देखें: ${v.link}`,
  },
  entitlement_blocked: {
    subject: (v) => `बिलिंग के कारण रुका: ${v.action}`,
    body: (v) => `${v.reason} बिलिंग देखें: ${v.link}`,
  },
};

/** Short labels used inside the messages above. */
export const BILLING_LABELS: Record<"en" | "hi", Record<string, string>> = {
  en: {
    AI_TURNS: "AI replies",
    VOICE_MINUTES: "AI call minutes",
    DOCUMENT_PAGES: "Document pages",
    CAMPAIGN_SENDS: "Campaign sends",
    OVERAGE: "Extra use is charged on your next invoice.",
    STOPPED: "It is paused until next month or a plan change.",
    TRIAL_ENDED: "Your free trial has ended.",
    PAYMENT_OVERDUE: "An invoice is more than 7 days overdue.",
    TOPUP: "Your wallet has been topped up.",
    INVOICE_PAID: "Your invoice is paid.",
    MESSAGE_MARKETING: "marketing messages",
    MESSAGE_BULK: "campaign messages",
    MESSAGE_SERVICE: "service messages",
    HUMAN_REPLY: "replies",
    AI_REPLY: "AI replies",
    AI_OUTBOUND_CALL: "AI calls",
    DOCUMENT_PROCESS: "document reading",
    CAMPAIGN_RUN: "campaigns",
    SUSPENDED: "The account is suspended.",
    PAYMENT_REQUIRED: "No plan has been paid for yet.",
    RESTRICTED: "The account is restricted (payment overdue).",
    FEATURE_NOT_IN_PLAN: "Your plan does not include this.",
    ALLOWANCE_USED_UP: "This month's allowance is used up.",
    WALLET_EMPTY: "The wallet is empty.",
  },
  hi: {
    AI_TURNS: "AI जवाब",
    VOICE_MINUTES: "AI कॉल मिनट",
    DOCUMENT_PAGES: "दस्तावेज़ पेज",
    CAMPAIGN_SENDS: "कैंपेन मैसेज",
    OVERAGE: "अतिरिक्त उपयोग का शुल्क अगले इनवॉइस में लगेगा।",
    STOPPED: "यह अगले महीने या प्लान बदलने तक रुका है।",
    TRIAL_ENDED: "आपका मुफ़्त ट्रायल खत्म हो गया है।",
    PAYMENT_OVERDUE: "एक इनवॉइस 7 दिन से ज़्यादा समय से बकाया है।",
    TOPUP: "आपका वॉलेट टॉप-अप हो गया है।",
    INVOICE_PAID: "आपके इनवॉइस का भुगतान हो गया है।",
    MESSAGE_MARKETING: "मार्केटिंग मैसेज",
    MESSAGE_BULK: "कैंपेन मैसेज",
    MESSAGE_SERVICE: "सर्विस मैसेज",
    HUMAN_REPLY: "जवाब",
    AI_REPLY: "AI जवाब",
    AI_OUTBOUND_CALL: "AI कॉल",
    DOCUMENT_PROCESS: "दस्तावेज़ पढ़ना",
    CAMPAIGN_RUN: "कैंपेन",
    SUSPENDED: "खाता निलंबित है।",
    PAYMENT_REQUIRED: "अभी तक किसी प्लान का भुगतान नहीं हुआ है।",
    RESTRICTED: "खाता सीमित है (भुगतान बकाया)।",
    FEATURE_NOT_IN_PLAN: "आपके प्लान में यह शामिल नहीं है।",
    ALLOWANCE_USED_UP: "इस महीने की सीमा पूरी हो गई है।",
    WALLET_EMPTY: "वॉलेट खाली है।",
  },
};

export function billingLabel(locale: string, key: string): string {
  const lang = locale === "hi" ? "hi" : "en";
  return BILLING_LABELS[lang][key] ?? BILLING_LABELS.en[key] ?? key;
}

export function billingText(
  locale: string,
  key: BillingTextKey,
  vars: Vars,
): { subject: string; text: string; locale: "en" | "hi" } {
  const lang = locale === "hi" ? "hi" : "en";
  const t = (lang === "hi" ? HI : EN)[key];
  return { subject: t.subject(vars), text: t.body(vars), locale: lang };
}

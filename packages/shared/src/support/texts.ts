/**
 * Team and account texts for support (emails and in-app), English and Hindi; other languages
 * get English. Customer (buyer) messages use the hub's templates instead.
 */
import type { AlertKind } from "./alerts.ts";

type Vars = Record<string, string>;
type Text = { subject: (v: Vars) => string; body: (v: Vars) => string };

export const SUPPORT_TEXT_KEYS = [
  "ticket_received",
  "ticket_reply",
  "ticket_resolved",
  "access_requested",
  "alert_opened",
  "service_new_request",
  "service_buyer_message",
  "service_breached",
  "complaint_flagged",
  "weekly_report",
] as const;
export type SupportTextKey = (typeof SUPPORT_TEXT_KEYS)[number];

const EN: Record<SupportTextKey, Text> = {
  ticket_received: {
    subject: (v) => `We received your request (ticket #${v.number})`,
    body: (v) => `Thank you. Ticket #${v.number}: ${v.subject}\n\nWe will reply by ${v.promised}.`,
  },
  ticket_reply: {
    subject: (v) => `Reply on ticket #${v.number}`,
    body: (v) =>
      `Eigen Estate support replied on ticket #${v.number} (${v.subject}):\n\n${v.message}`,
  },
  ticket_resolved: {
    subject: (v) => `Ticket #${v.number} is resolved`,
    body: (v) =>
      `Ticket #${v.number} (${v.subject}) is resolved. Please rate our help from 1 to 5 on the ticket. It closes by itself after ${v.days} days without a reply.`,
  },
  access_requested: {
    subject: (v) => `Support asks for access (ticket #${v.number})`,
    body: (v) =>
      `Eigen Estate support asks for ${v.hours} hours of read-only access to your company for ticket #${v.number}: ${v.reason}\n\nYou can allow or refuse it on the ticket. Every view is recorded in your audit log.`,
  },
  alert_opened: {
    subject: (v) => v.title ?? "",
    body: (v) => `${v.title}. ${v.detail ?? ""}`.trim(),
  },
  service_new_request: {
    subject: (v) => `New request ${v.reference}`,
    body: (v) => `${v.reference} (${v.category}): ${v.subject}`,
  },
  service_buyer_message: {
    subject: (v) => `New message on ${v.reference}`,
    body: (v) => v.message ?? "",
  },
  service_breached: {
    subject: (v) => `Response time passed: ${v.reference}`,
    body: (v) => `${v.reference} (${v.subject}) was not answered within the promised time.`,
  },
  complaint_flagged: {
    subject: (v) => `Serious complaint: ${v.reference}`,
    body: (v) =>
      `${v.reference} mentions ${v.terms}. Please call the buyer today. Do not argue or give legal advice.`,
  },
  weekly_report: {
    subject: (v) => `${v.company}: your week (${v.week})`,
    body: (v) => v.summary ?? "",
  },
};

const HI: Record<SupportTextKey, Text> = {
  ticket_received: {
    subject: (v) => `हमें आपका अनुरोध मिल गया (टिकट #${v.number})`,
    body: (v) => `धन्यवाद। टिकट #${v.number}: ${v.subject}\n\nहम ${v.promised} तक जवाब देंगे।`,
  },
  ticket_reply: {
    subject: (v) => `टिकट #${v.number} पर जवाब`,
    body: (v) =>
      `Eigen Estate सपोर्ट ने टिकट #${v.number} (${v.subject}) पर जवाब दिया:\n\n${v.message}`,
  },
  ticket_resolved: {
    subject: (v) => `टिकट #${v.number} हल हो गया`,
    body: (v) =>
      `टिकट #${v.number} (${v.subject}) हल हो गया है। कृपया टिकट पर 1 से 5 तक रेटिंग दें। ${v.days} दिन तक जवाब न आने पर यह अपने आप बंद हो जाएगा।`,
  },
  access_requested: {
    subject: (v) => `सपोर्ट ने एक्सेस माँगा (टिकट #${v.number})`,
    body: (v) =>
      `Eigen Estate सपोर्ट टिकट #${v.number} के लिए आपकी कंपनी का ${v.hours} घंटे का केवल-देखने वाला एक्सेस माँग रहा है: ${v.reason}\n\nआप टिकट पर इसे अनुमति दे या मना कर सकते हैं। हर बार देखना आपके ऑडिट लॉग में दर्ज होता है।`,
  },
  alert_opened: {
    subject: (v) => v.title ?? "",
    body: (v) => `${v.title}. ${v.detail ?? ""}`.trim(),
  },
  service_new_request: {
    subject: (v) => `नया अनुरोध ${v.reference}`,
    body: (v) => `${v.reference} (${v.category}): ${v.subject}`,
  },
  service_buyer_message: {
    subject: (v) => `${v.reference} पर नया संदेश`,
    body: (v) => v.message ?? "",
  },
  service_breached: {
    subject: (v) => `जवाब का समय निकल गया: ${v.reference}`,
    body: (v) => `${v.reference} (${v.subject}) का वादा किए गए समय में जवाब नहीं दिया गया।`,
  },
  complaint_flagged: {
    subject: (v) => `गंभीर शिकायत: ${v.reference}`,
    body: (v) =>
      `${v.reference} में ${v.terms} का ज़िक्र है। कृपया आज ही खरीदार को कॉल करें। बहस न करें और कानूनी सलाह न दें।`,
  },
  weekly_report: {
    subject: (v) => `${v.company}: आपका सप्ताह (${v.week})`,
    body: (v) => v.summary ?? "",
  },
};

export function supportText(
  locale: string,
  key: SupportTextKey,
  vars: Vars,
): { subject: string; text: string; locale: "en" | "hi" } {
  const lang = locale === "hi" ? "hi" : "en";
  const t = (lang === "hi" ? HI : EN)[key];
  return { subject: t.subject(vars), text: t.body(vars), locale: lang };
}

/** Alert titles (in-app cards and team emails). */
export const ALERT_TITLES: Record<AlertKind, { en: string; hi: string }> = {
  CIRCUIT_OPEN: {
    en: "A messaging provider keeps failing; sending is paused",
    hi: "एक मैसेजिंग प्रोवाइडर बार-बार विफल हो रहा है; भेजना रुका है",
  },
  WEBHOOK_FAILURES: {
    en: "Delivery updates from a provider are failing",
    hi: "एक प्रोवाइडर से डिलीवरी अपडेट विफल हो रहे हैं",
  },
  WHATSAPP_QUALITY: {
    en: "Your WhatsApp quality rating dropped",
    hi: "आपकी WhatsApp गुणवत्ता रेटिंग घट गई",
  },
  WHATSAPP_LIMIT: {
    en: "Your WhatsApp messaging limit dropped",
    hi: "आपकी WhatsApp संदेश सीमा घट गई",
  },
  TEMPLATE_REJECTED: { en: "A message template was rejected", hi: "एक संदेश टेम्पलेट अस्वीकार हुआ" },
  DLT_MISMATCH: {
    en: "An SMS does not match its DLT template",
    hi: "एक SMS अपने DLT टेम्पलेट से मेल नहीं खाता",
  },
  CAMPAIGN_AUTO_PAUSED: { en: "A campaign was paused automatically", hi: "एक कैंपेन अपने आप रुक गया" },
  NO_CALLER_ID: {
    en: "No valid caller ID: AI calls are paused",
    hi: "कोई मान्य कॉलर आईडी नहीं: AI कॉल रुकी हैं",
  },
  CALL_FAILURE_SPIKE: { en: "Many AI calls are failing", hi: "कई AI कॉल विफल हो रही हैं" },
  DOCUMENT_STUCK: { en: "Documents are waiting too long", hi: "दस्तावेज़ बहुत देर से रुके हैं" },
  SCANNER_DOWN: {
    en: "The virus scanner is not answering; uploads wait",
    hi: "वायरस स्कैनर जवाब नहीं दे रहा; अपलोड रुके हैं",
  },
  WALLET_LOW: { en: "Your wallet is running low", hi: "आपका वॉलेट कम हो रहा है" },
  INVOICE_UNPAID: { en: "An invoice is unpaid", hi: "एक चालान का भुगतान बाकी है" },
  NIGHTLY_CHECK_DIFF: { en: "The nightly check found differences", hi: "रात की जाँच में अंतर मिले" },
  GROUNDING_FAILURES: {
    en: "The AI advisor is often unsure of its answers",
    hi: "AI सलाहकार अक्सर अपने जवाबों को लेकर अनिश्चित है",
  },
  VOICE_SLOW: { en: "AI calls are answering slowly", hi: "AI कॉल धीमे जवाब दे रही हैं" },
};

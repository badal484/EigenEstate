/**
 * Why a message was not sent, in plain words, with the screen that fixes it. Used by the Help
 * assistant's diagnostic tools (facts, never guesses) and by the screens.
 */
export interface ReasonMeaning {
  en: string;
  hi: string;
  /** The screen with the fix (null: nothing to fix, it is working as intended). */
  fix: string | null;
}

const R = (en: string, hi: string, fix: string | null): ReasonMeaning => ({ en, hi, fix });

export const MESSAGE_REASONS: Record<string, ReasonMeaning> = {
  NO_CONSENT: R(
    "The customer has not given permission for this channel and purpose.",
    "ग्राहक ने इस चैनल और उद्देश्य के लिए अनुमति नहीं दी है।",
    "/contacts",
  ),
  WITHDRAWN: R(
    "The customer withdrew permission (for example, they replied STOP).",
    "ग्राहक ने अनुमति वापस ले ली (जैसे STOP भेजा)।",
    "/contacts",
  ),
  OPTED_OUT: R(
    "The customer opted out of all messages.",
    "ग्राहक ने सभी संदेशों से बाहर रहना चुना है।",
    "/contacts",
  ),
  SUPPRESSED: R(
    "This number or email is on your suppression list.",
    "यह नंबर या ईमेल आपकी रोक सूची में है।",
    "/settings/crm",
  ),
  INVALID_NUMBER: R("The phone number is not valid.", "फ़ोन नंबर मान्य नहीं है।", "/contacts"),
  INVALID_EMAIL: R("The email address is not valid.", "ईमेल पता मान्य नहीं है।", "/contacts"),
  QUIET_HOURS: R(
    "It was outside the allowed hours (09:00 to 21:00 India time, or your narrower setting); it waits for the morning.",
    "यह अनुमत समय (भारत समय 09:00 से 21:00, या आपकी सेटिंग) के बाहर था; सुबह तक रुका है।",
    "/settings/outbound",
  ),
  SCHEDULED_FOR_QUIET_HOURS: R(
    "It was scheduled inside quiet hours and moved to the next allowed time.",
    "इसे शांत समय में तय किया गया था, अगले अनुमत समय पर खिसकाया गया।",
    "/settings/outbound",
  ),
  AVOID_DAY: R(
    "The customer asked not to be contacted on this day.",
    "ग्राहक ने इस दिन संपर्क न करने को कहा है।",
    "/contacts",
  ),
  WEEKLY_LIMIT: R(
    "The customer already got the most marketing messages allowed this week.",
    "ग्राहक को इस सप्ताह अधिकतम मार्केटिंग संदेश मिल चुके हैं।",
    "/settings/crm",
  ),
  DND_CHECK_NEEDED: R(
    "Marketing calls and SMS need a DND registry check, and no registry is connected yet.",
    "मार्केटिंग कॉल और SMS के लिए DND जाँच चाहिए, और अभी कोई रजिस्ट्री जुड़ी नहीं है।",
    "/settings/channels",
  ),
  DND_REGISTERED: R(
    "The number is on the national do-not-disturb registry.",
    "यह नंबर राष्ट्रीय डू-नॉट-डिस्टर्ब रजिस्ट्री में है।",
    null,
  ),
  WINDOW_CLOSED: R(
    "WhatsApp allows free text only within 24 hours of the customer's last message. Send an approved template instead.",
    "WhatsApp ग्राहक के आखिरी संदेश के 24 घंटे के भीतर ही सामान्य टेक्स्ट की अनुमति देता है। इसकी जगह स्वीकृत टेम्पलेट भेजें।",
    "/settings/templates",
  ),
  TEMPLATE_NOT_FOUND: R(
    "The message template does not exist for this channel or language.",
    "इस चैनल या भाषा के लिए संदेश टेम्पलेट मौजूद नहीं है।",
    "/settings/templates",
  ),
  TEMPLATE_NOT_APPROVED: R(
    "The template is not approved yet (or was rejected).",
    "टेम्पलेट अभी स्वीकृत नहीं है (या अस्वीकार हुआ)।",
    "/settings/templates",
  ),
  DLT_VARIABLE_TOO_LONG: R(
    "A value is longer than the DLT template allows, so the SMS would not match it.",
    "एक मान DLT टेम्पलेट की सीमा से लंबा है, इसलिए SMS मेल नहीं खाएगा।",
    "/settings/templates",
  ),
  DLT_MISMATCH: R(
    "The SMS text does not match its registered DLT template.",
    "SMS का टेक्स्ट अपने पंजीकृत DLT टेम्पलेट से मेल नहीं खाता।",
    "/settings/templates",
  ),
  BILLING_WALLET_EMPTY: R(
    "Your wallet is empty, so marketing and campaign messages are paused.",
    "आपका वॉलेट खाली है, इसलिए मार्केटिंग और कैंपेन संदेश रुके हैं।",
    "/billing/wallet",
  ),
  BILLING_RESTRICTED: R(
    "Paid features are paused until the unpaid invoice is settled. Service messages still go.",
    "बकाया चालान चुकाने तक सशुल्क सुविधाएँ रुकी हैं। सेवा संदेश अब भी जाते हैं।",
    "/billing/invoices",
  ),
  BILLING_TRIAL_ENDED: R(
    "The trial ended without a plan.",
    "बिना प्लान के ट्रायल समाप्त हो गया।",
    "/billing/plans",
  ),
  BILLING_SUSPENDED: R(
    "Billing is suspended for your company. Please contact support.",
    "आपकी कंपनी का बिलिंग निलंबित है। कृपया सपोर्ट से संपर्क करें।",
    "/billing",
  ),
  BILLING_FEATURE_NOT_IN_PLAN: R(
    "This feature is not part of your plan.",
    "यह सुविधा आपके प्लान में नहीं है।",
    "/billing/plans",
  ),
  BILLING_ALLOWANCE_USED_UP: R(
    "This month's allowance is used up.",
    "इस महीने की सीमा पूरी हो गई है।",
    "/billing/usage",
  ),
  VOICE_NOT_AVAILABLE: R(
    "Voice messages cannot be sent through the hub.",
    "हब से वॉइस संदेश नहीं भेजे जा सकते।",
    null,
  ),
  DUPLICATE: R(
    "The same message was already sent a moment ago, so this copy was skipped.",
    "यही संदेश अभी-अभी भेजा गया था, इसलिए यह कॉपी छोड़ी गई।",
    null,
  ),
  CIRCUIT_OPEN: R(
    "The provider kept failing, so sending is paused for a few minutes.",
    "प्रोवाइडर बार-बार विफल हुआ, इसलिए कुछ मिनट के लिए भेजना रुका है।",
    "/settings/channels",
  ),
  NO_CONNECTION: R(
    "No channel is connected for this message.",
    "इस संदेश के लिए कोई चैनल जुड़ा नहीं है।",
    "/settings/channels",
  ),
};

/** The plain meaning of a reason code (unknown codes: "provider error" with the code shown). */
export function reasonMeaning(code: string): ReasonMeaning & { code: string } {
  const known =
    MESSAGE_REASONS[code] ?? (code.startsWith("DLT") ? MESSAGE_REASONS.DLT_MISMATCH : undefined);
  if (known) return { code, ...known };
  return {
    code,
    en: `The provider reported an error (${code}).`,
    hi: `प्रोवाइडर ने एक त्रुटि बताई (${code})।`,
    fix: "/settings/channels",
  };
}

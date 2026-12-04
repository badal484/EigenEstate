import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from "@eigen/shared";

/**
 * Email texts per language. English and Hindi are complete; other languages fall back to
 * English and are listed as untranslated by `pnpm i18n:check`.
 *
 * Placeholders look like {name}. Values are escaped when the HTML is built.
 */
export const EMAIL_TEMPLATES = [
  "verify_email",
  "reset_password",
  "invite",
  "new_device_login",
  "ownership_transferred",
  "support_access_granted",
  "site_visit_reminder",
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];

export interface TemplateText {
  subject: string;
  heading: string;
  /** Paragraphs before the button. */
  body: string[];
  /** Button label (only for emails with a link). */
  button?: string;
  /** Small print after the button. */
  note?: string;
}

type Catalog = Record<EmailTemplate, TemplateText> & { footer: string; greeting: string };

const en: Catalog = {
  greeting: "Hello {name},",
  footer:
    "You received this email because of your Eigen Estate account. If something looks wrong, reply to your company's administrator or contact Eigen Estate support.",
  verify_email: {
    subject: "Confirm your email address",
    heading: "Confirm your email address",
    body: ["Welcome to Eigen Estate. Please confirm that this is your email address."],
    button: "Confirm email",
    note: "This link works once and expires in 24 hours. If you did not sign up, you can ignore this email.",
  },
  reset_password: {
    subject: "Reset your password",
    heading: "Reset your password",
    body: ["We received a request to reset the password for your Eigen Estate account."],
    button: "Choose a new password",
    note: "This link works once and expires in 1 hour. Resetting your password logs you out on other devices. If you did not ask for this, you can ignore this email; your password stays the same.",
  },
  invite: {
    subject: "{inviter} invited you to join {company} on Eigen Estate",
    heading: "You are invited to {company}",
    body: ["{inviter} invited you to join {company} on Eigen Estate as {role}."],
    button: "Accept the invitation",
    note: "This invitation expires on {expires}. If you were not expecting it, you can ignore this email.",
  },
  new_device_login: {
    subject: "New login to your Eigen Estate account",
    heading: "New login from a new device",
    body: [
      "Your account was just used to log in from a device we have not seen before.",
      "Time: {time}",
      "Device: {device}",
      'If this was you, there is nothing to do. If not, reset your password now and log out other sessions from "My sessions".',
    ],
    button: "Review my sessions",
  },
  ownership_transferred: {
    subject: "Ownership of {company} was transferred",
    heading: "Company ownership changed",
    body: ["{from} transferred ownership of {company} to {to}.", "Time: {time}"],
    button: "Open Eigen Estate",
  },
  support_access_granted: {
    subject: "Support access to {company} was granted",
    heading: "Eigen Estate support can now view {company}",
    body: [
      "{granter} allowed Eigen Estate support to view your company's data until {expires}.",
      "Every action support takes is recorded in your audit log. An owner or administrator can end this access at any time.",
    ],
    button: "Manage support access",
  },
  site_visit_reminder: {
    subject: "Site visit at {when}",
    heading: "Upcoming site visit",
    body: ["Reminder: you have a site visit with {customer} at {when}.", "Place: {place}"],
    button: "Open site visits",
  },
};

const hi: Catalog = {
  greeting: "नमस्ते {name},",
  footer:
    "आपको यह ईमेल आपके Eigen Estate खाते के कारण मिला है। अगर कुछ गलत लगे, तो अपनी कंपनी के व्यवस्थापक या Eigen Estate सहायता से संपर्क करें।",
  verify_email: {
    subject: "अपना ईमेल पता पुष्टि करें",
    heading: "अपना ईमेल पता पुष्टि करें",
    body: ["Eigen Estate में आपका स्वागत है। कृपया पुष्टि करें कि यह आपका ईमेल पता है।"],
    button: "ईमेल पुष्टि करें",
    note: "यह लिंक एक बार काम करता है और 24 घंटे में समाप्त हो जाता है। अगर आपने साइन अप नहीं किया, तो इस ईमेल को अनदेखा करें।",
  },
  reset_password: {
    subject: "अपना पासवर्ड रीसेट करें",
    heading: "अपना पासवर्ड रीसेट करें",
    body: ["हमें आपके Eigen Estate खाते का पासवर्ड रीसेट करने का अनुरोध मिला है।"],
    button: "नया पासवर्ड चुनें",
    note: "यह लिंक एक बार काम करता है और 1 घंटे में समाप्त हो जाता है। पासवर्ड रीसेट करने से आप दूसरे डिवाइस पर लॉग आउट हो जाते हैं। अगर आपने यह अनुरोध नहीं किया, तो इस ईमेल को अनदेखा करें; आपका पासवर्ड वही रहेगा।",
  },
  invite: {
    subject: "{inviter} ने आपको Eigen Estate पर {company} से जुड़ने के लिए आमंत्रित किया है",
    heading: "{company} में आपका आमंत्रण",
    body: ["{inviter} ने आपको Eigen Estate पर {company} में {role} के रूप में जुड़ने के लिए आमंत्रित किया है।"],
    button: "आमंत्रण स्वीकार करें",
    note: "यह आमंत्रण {expires} को समाप्त होगा। अगर आप इसकी उम्मीद नहीं कर रहे थे, तो इस ईमेल को अनदेखा करें।",
  },
  new_device_login: {
    subject: "आपके Eigen Estate खाते में नया लॉगिन",
    heading: "नए डिवाइस से लॉगिन",
    body: [
      "आपके खाते से अभी एक ऐसे डिवाइस से लॉग इन किया गया जिसे हमने पहले नहीं देखा।",
      "समय: {time}",
      "डिवाइस: {device}",
      'अगर यह आप थे, तो कुछ करने की ज़रूरत नहीं है। अगर नहीं, तो अभी अपना पासवर्ड रीसेट करें और "मेरे सत्र" से दूसरे सत्रों से लॉग आउट करें।',
    ],
    button: "मेरे सत्र देखें",
  },
  ownership_transferred: {
    subject: "{company} का स्वामित्व स्थानांतरित किया गया",
    heading: "कंपनी का स्वामित्व बदला",
    body: ["{from} ने {company} का स्वामित्व {to} को स्थानांतरित किया।", "समय: {time}"],
    button: "Eigen Estate खोलें",
  },
  support_access_granted: {
    subject: "{company} के लिए सहायता पहुँच दी गई",
    heading: "Eigen Estate सहायता अब {company} देख सकती है",
    body: [
      "{granter} ने Eigen Estate सहायता को {expires} तक आपकी कंपनी का डेटा देखने की अनुमति दी है।",
      "सहायता द्वारा की गई हर कार्रवाई आपके ऑडिट लॉग में दर्ज होती है। मालिक या व्यवस्थापक इस पहुँच को कभी भी समाप्त कर सकते हैं।",
    ],
    button: "सहायता पहुँच प्रबंधित करें",
  },
  site_visit_reminder: {
    subject: "{when} पर साइट विज़िट",
    heading: "आने वाली साइट विज़िट",
    body: ["याद दिलाना: {when} पर {customer} के साथ आपकी साइट विज़िट है।", "स्थान: {place}"],
    button: "साइट विज़िट खोलें",
  },
};

/** Role names inside emails. */
const ROLE_NAMES: Partial<Record<Locale, Record<string, string>>> = {
  en: {
    OWNER: "Owner",
    ADMIN: "Administrator",
    MANAGER: "Manager",
    AGENT: "Agent",
    CHANNEL_PARTNER: "Channel partner",
    VIEWER: "Viewer",
  },
  hi: {
    OWNER: "मालिक",
    ADMIN: "व्यवस्थापक",
    MANAGER: "प्रबंधक",
    AGENT: "एजेंट",
    CHANNEL_PARTNER: "चैनल पार्टनर",
    VIEWER: "दर्शक",
  },
};

export const EMAIL_CATALOGS: Partial<Record<Locale, Catalog>> = { en, hi };

export function catalogFor(locale: Locale): Catalog {
  return EMAIL_CATALOGS[locale] ?? EMAIL_CATALOGS[DEFAULT_LOCALE]!;
}

export function roleName(role: string, locale: Locale): string {
  return ROLE_NAMES[locale]?.[role] ?? ROLE_NAMES.en?.[role] ?? role;
}

/** Languages whose emails are still shown in English. */
export function untranslatedEmailLocales(): Locale[] {
  return LOCALE_CODES.filter((code) => !EMAIL_CATALOGS[code]);
}

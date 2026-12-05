import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "@eigen/shared";
import { fill } from "../email/render.ts";

/**
 * Texts for team notifications (bell and email). English and Hindi are complete; other
 * languages use English until translated.
 */
type Key =
  | "leadAssignedTitle"
  | "leadAssignedBody"
  | "visitSoonTitle"
  | "visitSoonBody"
  | "taskDueTitle"
  | "taskDueBody"
  | "customerMessageTitle"
  | "messageFailedTitle"
  | "messageFailedBody"
  | "circuitTitle"
  | "circuitBody"
  | "digestSubject"
  | "digestIntro"
  | "digestOpen";

const en: Record<Key, string> = {
  leadAssignedTitle: "New lead assigned to you: {name}",
  leadAssignedBody: "Open the contact to follow up.",
  visitSoonTitle: "Site visit at {when}",
  visitSoonBody: "With {customer}. Place: {place}",
  taskDueTitle: "Task due today: {title}",
  taskDueBody: "Open your tasks to complete it.",
  customerMessageTitle: "New {channel} message from {name}",
  messageFailedTitle: "A message to {name} could not be sent",
  messageFailedBody: "Reason: {reason}. Open the message log for details.",
  circuitTitle: "{channel} sending is paused",
  circuitBody:
    "Several messages failed in a row, so sending through this connection is paused until {until}. Waiting messages are retried automatically. Check the connection in Settings > Channels.",
  digestSubject: "Your daily summary: {count} notifications",
  digestIntro: "Here is what happened since your last summary:",
  digestOpen: "Open Eigen Estate",
};

const hi: Record<Key, string> = {
  leadAssignedTitle: "आपको नई लीड सौंपी गई: {name}",
  leadAssignedBody: "फ़ॉलो अप के लिए संपर्क खोलें।",
  visitSoonTitle: "{when} पर साइट विज़िट",
  visitSoonBody: "{customer} के साथ। स्थान: {place}",
  taskDueTitle: "आज का कार्य: {title}",
  taskDueBody: "इसे पूरा करने के लिए अपने कार्य खोलें।",
  customerMessageTitle: "{name} से नया {channel} संदेश",
  messageFailedTitle: "{name} को संदेश नहीं भेजा जा सका",
  messageFailedBody: "कारण: {reason}। विवरण के लिए संदेश लॉग खोलें।",
  circuitTitle: "{channel} भेजना रोका गया है",
  circuitBody:
    "लगातार कई संदेश विफल हुए, इसलिए इस कनेक्शन से भेजना {until} तक रोका गया है। प्रतीक्षा कर रहे संदेश अपने आप दोबारा भेजे जाएंगे। सेटिंग्स > चैनल में कनेक्शन जाँचें।",
  digestSubject: "आपका दैनिक सारांश: {count} सूचनाएँ",
  digestIntro: "आपके पिछले सारांश के बाद यह हुआ:",
  digestOpen: "Eigen Estate खोलें",
};

const CATALOGS: Partial<Record<Locale, Record<Key, string>>> = { en, hi };

export function teamText(
  locale: string | null | undefined,
  key: Key,
  vars: Record<string, string> = {},
) {
  const l: Locale = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  return fill((CATALOGS[l] ?? en)[key], vars);
}

export const CHANNEL_NAMES: Record<string, Partial<Record<Locale, string>>> = {
  WHATSAPP: { en: "WhatsApp", hi: "WhatsApp" },
  SMS: { en: "SMS", hi: "SMS" },
  EMAIL: { en: "Email", hi: "ईमेल" },
  VOICE: { en: "Voice", hi: "वॉइस" },
};
export const channelName = (channel: string, locale: string) =>
  CHANNEL_NAMES[channel]?.[isSupportedLocale(locale) ? locale : "en"] ??
  CHANNEL_NAMES[channel]?.en ??
  channel;

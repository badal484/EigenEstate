import type { Locale } from "../locales.ts";
import type { MessageChannel } from "./channels.ts";
import type { TemplateVariable } from "./render.ts";

/**
 * Starter templates installed for every company, complete in English and Hindi for email,
 * WhatsApp and SMS. Other languages are added by the company (the library shows them as
 * untranslated). Companies may edit them; an edit creates a new version.
 *
 * Text conventions: {{variables}}; WhatsApp and email share the same body; SMS is shorter and
 * always names the company (DLT templates must match the registered text exactly).
 */
export interface StarterText {
  subject: string;
  body: string;
  sms: string;
}

export interface StarterTemplate {
  key: string;
  purpose: "SERVICE" | "MARKETING";
  /** Channels tried in order when the sender says "use template default". */
  defaultChannels: MessageChannel[];
  variables: TemplateVariable[];
  texts: Partial<Record<Locale, StarterText>> & { en: StarterText; hi: StarterText };
}

const v = (name: string, type: TemplateVariable["type"] = "text"): TemplateVariable => ({
  name,
  type,
});

const SERVICE_CHANNELS: MessageChannel[] = ["WHATSAPP", "SMS", "EMAIL"];
const MARKETING_CHANNELS: MessageChannel[] = ["WHATSAPP", "EMAIL"];

function paymentDue(key: string, en: string, hi: string): StarterTemplate {
  return {
    key,
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("amount", "money"), v("due_date", "date"), v("unit"), v("company")],
    texts: {
      en: {
        subject: `Payment reminder: ${en}`,
        body: `Hello {{name}},\n\nThis is a reminder that a payment of {{amount}} for unit {{unit}} is due ${en} ({{due_date}}).\n\nIf you have already paid, please ignore this message. Thank you.\n\n{{company}}`,
        sms: `Dear {{name}}, payment of {{amount}} for unit {{unit}} is due on {{due_date}}. Ignore if already paid. - {{company}}`,
      },
      hi: {
        subject: `भुगतान अनुस्मारक: ${hi}`,
        body: `नमस्ते {{name}},\n\nयह याद दिलाने के लिए है कि यूनिट {{unit}} के लिए {{amount}} का भुगतान ${hi} ({{due_date}}) देय है।\n\nयदि आप भुगतान कर चुके हैं, तो कृपया इस संदेश को अनदेखा करें। धन्यवाद।\n\n{{company}}`,
        sms: `प्रिय {{name}}, यूनिट {{unit}} के लिए {{amount}} का भुगतान {{due_date}} को देय है। भुगतान हो चुका हो तो अनदेखा करें। - {{company}}`,
      },
    },
  };
}

/**
 * Buyer deadline reminders (ADR 0073): one template per timing for every buyer deadline kind;
 * {{task}} is the kind's sentence (BUYER_DEADLINE_TASK) in the buyer's language.
 */
function deadlineDue(key: string, en: string, hi: string): StarterTemplate {
  return {
    key,
    purpose: "SERVICE",
    defaultChannels: ["EMAIL"],
    variables: [v("name"), v("task"), v("due_date", "date"), v("company")],
    texts: {
      en: {
        subject: `Reminder: due ${en}`,
        body: `Hello {{name}},\n\n{{task}}\n\nDate: {{due_date}} (${en}).\n\nIf this is already done, please ignore this message. Thank you.\n\n{{company}}`,
        sms: `Dear {{name}}, {{task}} Date: {{due_date}}. Ignore if already done. - {{company}}`,
      },
      hi: {
        subject: `अनुस्मारक: ${hi} देय`,
        body: `नमस्ते {{name}},\n\n{{task}}\n\nतारीख: {{due_date}} (${hi})।\n\nयदि यह हो चुका है, तो कृपया इस संदेश को अनदेखा करें। धन्यवाद।\n\n{{company}}`,
        sms: `प्रिय {{name}}, {{task}} तारीख: {{due_date}}। हो चुका हो तो अनदेखा करें। - {{company}}`,
      },
    },
  };
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    key: "welcome",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("company")],
    texts: {
      en: {
        subject: "Welcome to {{company}}",
        body: "Hello {{name}},\n\nThank you for getting in touch with {{company}}. We are happy to help you find the right home.\n\nReply to this message any time with your questions.",
        sms: "Dear {{name}}, welcome to {{company}}. We will help you find the right home. - {{company}}",
      },
      hi: {
        subject: "{{company}} में आपका स्वागत है",
        body: "नमस्ते {{name}},\n\n{{company}} से संपर्क करने के लिए धन्यवाद। सही घर ढूँढने में आपकी मदद करके हमें खुशी होगी।\n\nअपने सवालों के लिए कभी भी इस संदेश का जवाब दें।",
        sms: "प्रिय {{name}}, {{company}} में आपका स्वागत है। हम सही घर ढूँढने में आपकी मदद करेंगे। - {{company}}",
      },
    },
  },
  {
    key: "enquiry_received",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("project"), v("company")],
    texts: {
      en: {
        subject: "We received your enquiry",
        body: "Hello {{name}},\n\nWe received your enquiry about {{project}}. One of our advisors will contact you shortly.\n\n{{company}}",
        sms: "Dear {{name}}, we received your enquiry about {{project}}. Our advisor will call you soon. - {{company}}",
      },
      hi: {
        subject: "हमें आपकी पूछताछ मिल गई है",
        body: "नमस्ते {{name}},\n\nहमें {{project}} के बारे में आपकी पूछताछ मिल गई है। हमारे सलाहकार जल्द ही आपसे संपर्क करेंगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{project}} के बारे में आपकी पूछताछ मिल गई है। हमारे सलाहकार जल्द कॉल करेंगे। - {{company}}",
      },
    },
  },
  {
    key: "site_visit_confirmed",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("project"), v("visit_time", "datetime"), v("company")],
    texts: {
      en: {
        subject: "Your site visit is confirmed",
        body: "Hello {{name}},\n\nYour site visit to {{project}} is confirmed for {{visit_time}}.\n\nPlease reply to this message if you need to change the time.\n\n{{company}}",
        sms: "Dear {{name}}, your site visit to {{project}} is confirmed for {{visit_time}}. - {{company}}",
      },
      hi: {
        subject: "आपकी साइट विज़िट पक्की हो गई है",
        body: "नमस्ते {{name}},\n\n{{project}} की आपकी साइट विज़िट {{visit_time}} के लिए पक्की हो गई है।\n\nसमय बदलना हो तो कृपया इस संदेश का जवाब दें।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{project}} की आपकी साइट विज़िट {{visit_time}} के लिए पक्की है। - {{company}}",
      },
    },
  },
  {
    key: "site_visit_reminder_1d",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("project"), v("visit_time", "datetime"), v("company")],
    texts: {
      en: {
        subject: "Reminder: your site visit is tomorrow",
        body: "Hello {{name}},\n\nA reminder that your site visit to {{project}} is tomorrow, {{visit_time}}.\n\nWe look forward to meeting you.\n\n{{company}}",
        sms: "Dear {{name}}, reminder: your site visit to {{project}} is tomorrow, {{visit_time}}. - {{company}}",
      },
      hi: {
        subject: "याद दिलाना: आपकी साइट विज़िट कल है",
        body: "नमस्ते {{name}},\n\nयाद दिला दें कि {{project}} की आपकी साइट विज़िट कल, {{visit_time}} को है।\n\nआपसे मिलने का इंतज़ार रहेगा।\n\n{{company}}",
        sms: "प्रिय {{name}}, याद दिला दें: {{project}} की आपकी साइट विज़िट कल, {{visit_time}} को है। - {{company}}",
      },
    },
  },
  {
    key: "site_visit_reminder_2h",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("project"), v("visit_time", "datetime"), v("company")],
    texts: {
      en: {
        subject: "Your site visit is in 2 hours",
        body: "Hello {{name}},\n\nYour site visit to {{project}} is in about 2 hours, at {{visit_time}}.\n\nSee you soon.\n\n{{company}}",
        sms: "Dear {{name}}, your site visit to {{project}} is at {{visit_time}}, in about 2 hours. - {{company}}",
      },
      hi: {
        subject: "आपकी साइट विज़िट 2 घंटे में है",
        body: "नमस्ते {{name}},\n\n{{project}} की आपकी साइट विज़िट लगभग 2 घंटे में, {{visit_time}} पर है।\n\nजल्द मिलते हैं।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{project}} की आपकी साइट विज़िट {{visit_time}} पर, लगभग 2 घंटे में है। - {{company}}",
      },
    },
  },
  {
    key: "booking_confirmation",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [
      v("name"),
      v("unit"),
      v("project"),
      v("booking_ref"),
      v("amount", "money"),
      v("company"),
    ],
    texts: {
      en: {
        subject: "Booking confirmed: {{unit}}, {{project}}",
        body: "Hello {{name}},\n\nCongratulations! Your booking of unit {{unit}} in {{project}} is confirmed. Booking reference: {{booking_ref}}. Booking amount received: {{amount}}.\n\nWe will share the next steps and the payment schedule shortly.\n\n{{company}}",
        sms: "Dear {{name}}, booking of unit {{unit}} in {{project}} is confirmed. Ref {{booking_ref}}, amount {{amount}}. - {{company}}",
      },
      hi: {
        subject: "बुकिंग पक्की: {{unit}}, {{project}}",
        body: "नमस्ते {{name}},\n\nबधाई हो! {{project}} में यूनिट {{unit}} की आपकी बुकिंग पक्की हो गई है। बुकिंग संदर्भ: {{booking_ref}}। प्राप्त बुकिंग राशि: {{amount}}।\n\nहम जल्द ही अगले कदम और भुगतान अनुसूची साझा करेंगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{project}} में यूनिट {{unit}} की बुकिंग पक्की। संदर्भ {{booking_ref}}, राशि {{amount}}। - {{company}}",
      },
    },
  },
  paymentDue("payment_due_7d", "in 7 days", "7 दिनों में"),
  paymentDue("payment_due_3d", "in 3 days", "3 दिनों में"),
  paymentDue("payment_due_1d", "tomorrow", "कल"),
  paymentDue("payment_due_today", "today", "आज"),
  deadlineDue("deadline_due_7d", "in 7 days", "7 दिनों में"),
  deadlineDue("deadline_due_3d", "in 3 days", "3 दिनों में"),
  deadlineDue("deadline_due_1d", "tomorrow", "कल"),
  deadlineDue("deadline_due_today", "today", "आज"),
  {
    key: "payment_received",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("amount", "money"), v("paid_on", "date"), v("unit"), v("company")],
    texts: {
      en: {
        subject: "Payment received: {{amount}}",
        body: "Hello {{name}},\n\nWe received your payment of {{amount}} for unit {{unit}} on {{paid_on}}. Thank you.\n\n{{company}}",
        sms: "Dear {{name}}, we received {{amount}} for unit {{unit}} on {{paid_on}}. Thank you. - {{company}}",
      },
      hi: {
        subject: "भुगतान प्राप्त: {{amount}}",
        body: "नमस्ते {{name}},\n\nहमें यूनिट {{unit}} के लिए {{paid_on}} को आपका {{amount}} का भुगतान मिल गया है। धन्यवाद।\n\n{{company}}",
        sms: "प्रिय {{name}}, यूनिट {{unit}} के लिए {{paid_on}} को {{amount}} प्राप्त हुए। धन्यवाद। - {{company}}",
      },
    },
  },
  {
    key: "document_requested",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("document"), v("company")],
    texts: {
      en: {
        subject: "Document needed: {{document}}",
        body: "Hello {{name}},\n\nTo continue, we need a copy of your {{document}}. You can reply to this message with a photo or PDF.\n\nPlease do not send your full Aadhaar number in a message.\n\n{{company}}",
        sms: "Dear {{name}}, please share a copy of your {{document}} to continue. - {{company}}",
      },
      hi: {
        subject: "दस्तावेज़ चाहिए: {{document}}",
        body: "नमस्ते {{name}},\n\nआगे बढ़ने के लिए हमें आपके {{document}} की एक प्रति चाहिए। आप इस संदेश के जवाब में फ़ोटो या PDF भेज सकते हैं।\n\nकृपया संदेश में अपना पूरा आधार नंबर न भेजें।\n\n{{company}}",
        sms: "प्रिय {{name}}, आगे बढ़ने के लिए कृपया अपने {{document}} की प्रति साझा करें। - {{company}}",
      },
    },
  },
  {
    key: "document_received",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("document"), v("company")],
    texts: {
      en: {
        subject: "Document received: {{document}}",
        body: "Hello {{name}},\n\nThank you, we received your {{document}}. We will let you know if anything else is needed.\n\n{{company}}",
        sms: "Dear {{name}}, we received your {{document}}. Thank you. - {{company}}",
      },
      hi: {
        subject: "दस्तावेज़ प्राप्त: {{document}}",
        body: "नमस्ते {{name}},\n\nधन्यवाद, हमें आपका {{document}} मिल गया है। कुछ और चाहिए होगा तो हम आपको बताएँगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, हमें आपका {{document}} मिल गया है। धन्यवाद। - {{company}}",
      },
    },
  },
  {
    key: "general_follow_up",
    purpose: "MARKETING",
    defaultChannels: MARKETING_CHANNELS,
    variables: [v("name"), v("company")],
    texts: {
      en: {
        subject: "Still looking for a home?",
        body: "Hello {{name}},\n\nAre you still looking for a home? We have new options that may suit you. Reply to this message and we will share them.\n\n{{company}}",
        sms: "Dear {{name}}, still looking for a home? We have new options for you. Reply to know more. - {{company}}",
      },
      hi: {
        subject: "क्या आप अभी भी घर ढूँढ रहे हैं?",
        body: "नमस्ते {{name}},\n\nक्या आप अभी भी घर ढूँढ रहे हैं? हमारे पास आपके लिए नए विकल्प हैं। इस संदेश का जवाब दें, हम उन्हें साझा करेंगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, क्या अभी भी घर ढूँढ रहे हैं? आपके लिए नए विकल्प हैं। जानने के लिए जवाब दें। - {{company}}",
      },
    },
  },
  {
    key: "new_project_launch",
    purpose: "MARKETING",
    defaultChannels: MARKETING_CHANNELS,
    variables: [v("name"), v("project"), v("locality"), v("company")],
    texts: {
      en: {
        subject: "New launch: {{project}} in {{locality}}",
        body: "Hello {{name}},\n\n{{company}} is launching {{project}} in {{locality}}. Launch prices are available for a short time.\n\nReply to this message to book a site visit.",
        sms: "Dear {{name}}, {{project}} launches in {{locality}}. Reply to book a site visit. - {{company}}",
      },
      hi: {
        subject: "नया लॉन्च: {{locality}} में {{project}}",
        body: "नमस्ते {{name}},\n\n{{company}} {{locality}} में {{project}} लॉन्च कर रहा है। लॉन्च कीमतें थोड़े समय के लिए उपलब्ध हैं।\n\nसाइट विज़िट बुक करने के लिए इस संदेश का जवाब दें।",
        sms: "प्रिय {{name}}, {{locality}} में {{project}} लॉन्च हो रहा है। साइट विज़िट के लिए जवाब दें। - {{company}}",
      },
    },
  },
  {
    key: "visit_missed",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("company")],
    texts: {
      en: {
        subject: "We missed you at the site visit",
        body: "Hello {{name}},\n\nWe missed you at your site visit today. No problem: reply to this message with a day and time that suits you and we will book a new visit.\n\n{{company}}",
        sms: "Dear {{name}}, we missed you at the site visit. Reply with a suitable day and time to book again. - {{company}}",
      },
      hi: {
        subject: "साइट विज़िट पर हम आपसे नहीं मिल पाए",
        body: "नमस्ते {{name}},\n\nआज आपकी साइट विज़िट पर हम आपसे नहीं मिल पाए। कोई बात नहीं: अपनी सुविधा का दिन और समय इस संदेश के जवाब में भेजें, हम नई विज़िट बुक कर देंगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, साइट विज़िट पर हम आपसे नहीं मिल पाए। नई विज़िट के लिए सुविधा का दिन और समय भेजें। - {{company}}",
      },
    },
  },
  {
    key: "visit_feedback",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("company")],
    texts: {
      en: {
        subject: "How was your site visit?",
        body: "Hello {{name}},\n\nThank you for visiting with {{company}}. How did you like the homes you saw? Reply to this message with your thoughts or any questions.",
        sms: "Dear {{name}}, thank you for your site visit. How did you like it? Reply with your feedback. - {{company}}",
      },
      hi: {
        subject: "आपकी साइट विज़िट कैसी रही?",
        body: "नमस्ते {{name}},\n\n{{company}} के साथ विज़िट के लिए धन्यवाद। आपको देखे गए घर कैसे लगे? अपनी राय या सवाल इस संदेश के जवाब में भेजें।",
        sms: "प्रिय {{name}}, साइट विज़िट के लिए धन्यवाद। आपको कैसी लगी? अपनी राय भेजें। - {{company}}",
      },
    },
  },
  {
    key: "opt_out_confirmed",
    purpose: "SERVICE",
    defaultChannels: ["WHATSAPP", "SMS"],
    variables: [v("company")],
    texts: {
      en: {
        subject: "You will not receive marketing messages",
        body: "You will no longer receive marketing messages from {{company}} here. Reply START to subscribe again.",
        sms: "You will not get marketing SMS from {{company}}. Reply START to subscribe again. - {{company}}",
      },
      hi: {
        subject: "आपको मार्केटिंग संदेश नहीं मिलेंगे",
        body: "अब आपको यहाँ {{company}} से मार्केटिंग संदेश नहीं मिलेंगे। फिर से सदस्यता के लिए START भेजें।",
        sms: "आपको {{company}} से मार्केटिंग SMS नहीं मिलेंगे। फिर से सदस्यता के लिए START भेजें। - {{company}}",
      },
    },
  },
  {
    key: "opt_in_confirmed",
    purpose: "SERVICE",
    defaultChannels: ["WHATSAPP", "SMS"],
    variables: [v("company")],
    texts: {
      en: {
        subject: "You are subscribed again",
        body: "Thank you. You will receive messages about new homes from {{company}} again. Reply STOP at any time to stop them.",
        sms: "You are subscribed again to messages from {{company}}. Reply STOP to stop. - {{company}}",
      },
      hi: {
        subject: "आपकी सदस्यता फिर से शुरू हो गई है",
        body: "धन्यवाद। आपको {{company}} से नए घरों के बारे में संदेश फिर से मिलेंगे। रोकने के लिए कभी भी STOP भेजें।",
        sms: "{{company}} के संदेशों की आपकी सदस्यता फिर शुरू हुई। रोकने के लिए STOP भेजें। - {{company}}",
      },
    },
  },
  {
    // Sent by the AI advisor when a web chat visitor proves their number (hasSecret: never stored).
    key: "verification_code",
    purpose: "SERVICE",
    defaultChannels: ["WHATSAPP", "SMS"],
    variables: [v("code"), v("minutes"), v("company")],
    texts: {
      en: {
        subject: "Your verification code",
        body: "{{code}} is your {{company}} verification code. It is valid for {{minutes}} minutes. Do not share it with anyone.",
        sms: "{{code}} is your verification code for {{company}}. Valid {{minutes}} min. Do not share it. - {{company}}",
      },
      hi: {
        subject: "आपका सत्यापन कोड",
        body: "{{code}} आपका {{company}} सत्यापन कोड है। यह {{minutes}} मिनट तक मान्य है। इसे किसी के साथ साझा न करें।",
        sms: "{{code}} {{company}} के लिए आपका सत्यापन कोड है। {{minutes}} मिनट तक मान्य। किसी को न बताएं। - {{company}}",
      },
    },
  },
  // --- the buyers' service desk (Prompt 10) ---
  {
    key: "service_request_received",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("reference"), v("promised"), v("company")],
    texts: {
      en: {
        subject: "Request received: {{reference}}",
        body: "Hello {{name}},\n\nWe have received your request. Your reference is {{reference}}. We will reply by {{promised}}.\n\n{{company}}",
        sms: "Dear {{name}}, request received. Ref {{reference}}. Reply by {{promised}}. - {{company}}",
      },
      hi: {
        subject: "अनुरोध प्राप्त: {{reference}}",
        body: "नमस्ते {{name}},\n\nहमें आपका अनुरोध मिल गया है। आपका संदर्भ नंबर {{reference}} है। हम {{promised}} तक जवाब देंगे।\n\n{{company}}",
        sms: "प्रिय {{name}}, अनुरोध प्राप्त। संदर्भ {{reference}}। जवाब {{promised}} तक। - {{company}}",
      },
    },
  },
  {
    key: "service_request_update",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("reference"), v("message"), v("company")],
    texts: {
      en: {
        subject: "Update on {{reference}}",
        body: "Hello {{name}},\n\nAn update on your request {{reference}}:\n\n{{message}}\n\n{{company}}",
        sms: "Dear {{name}}, update on {{reference}}: {{message}} - {{company}}",
      },
      hi: {
        subject: "{{reference}} पर अपडेट",
        body: "नमस्ते {{name}},\n\nआपके अनुरोध {{reference}} पर अपडेट:\n\n{{message}}\n\n{{company}}",
        sms: "प्रिय {{name}}, {{reference}} पर अपडेट: {{message}} - {{company}}",
      },
    },
  },
  {
    key: "service_request_waiting",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("reference"), v("message"), v("company")],
    texts: {
      en: {
        subject: "We need something from you: {{reference}}",
        body: "Hello {{name}},\n\nTo continue with your request {{reference}}, we need the following from you:\n\n{{message}}\n\nYou can reply to this message.\n\n{{company}}",
        sms: "Dear {{name}}, for {{reference}} we need: {{message}} - {{company}}",
      },
      hi: {
        subject: "आपसे कुछ जानकारी चाहिए: {{reference}}",
        body: "नमस्ते {{name}},\n\nआपके अनुरोध {{reference}} को आगे बढ़ाने के लिए हमें आपसे यह चाहिए:\n\n{{message}}\n\nआप इस संदेश का जवाब दे सकते हैं।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{reference}} के लिए हमें चाहिए: {{message}} - {{company}}",
      },
    },
  },
  {
    key: "service_request_resolved",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("reference"), v("company")],
    texts: {
      en: {
        subject: "Resolved: {{reference}}",
        body: "Hello {{name}},\n\nYour request {{reference}} is resolved. How did we do? Reply with a number from 1 (poor) to 5 (excellent).\n\n{{company}}",
        sms: "Dear {{name}}, {{reference}} is resolved. Rate us 1-5 by replying. - {{company}}",
      },
      hi: {
        subject: "हल हो गया: {{reference}}",
        body: "नमस्ते {{name}},\n\nआपका अनुरोध {{reference}} हल हो गया है। हमारी सेवा कैसी रही? 1 (खराब) से 5 (बहुत अच्छी) तक कोई संख्या भेजें।\n\n{{company}}",
        sms: "प्रिय {{name}}, {{reference}} हल हो गया। 1-5 में रेटिंग भेजें। - {{company}}",
      },
    },
  },
  {
    key: "snag_fixed",
    purpose: "SERVICE",
    defaultChannels: SERVICE_CHANNELS,
    variables: [v("name"), v("reference"), v("snag"), v("company")],
    texts: {
      en: {
        subject: "Fixed: {{snag}} ({{reference}})",
        body: "Hello {{name}},\n\nWe have fixed: {{snag}}. Please check it and reply OK if you are happy, or tell us what is still wrong.\n\nReference: {{reference}}\n\n{{company}}",
        sms: "Dear {{name}}, fixed: {{snag}} ({{reference}}). Reply OK or tell us what is wrong. - {{company}}",
      },
      hi: {
        subject: "ठीक किया गया: {{snag}} ({{reference}})",
        body: "नमस्ते {{name}},\n\nहमने यह ठीक कर दिया है: {{snag}}। कृपया जाँच लें और संतुष्ट हों तो OK लिखें, या बताएँ कि क्या अब भी ठीक नहीं है।\n\nसंदर्भ: {{reference}}\n\n{{company}}",
        sms: "प्रिय {{name}}, ठीक किया गया: {{snag}} ({{reference}})। OK लिखें या कमी बताएँ। - {{company}}",
      },
    },
  },
];

export const STARTER_TEMPLATE_KEYS = STARTER_TEMPLATES.map((t) => t.key);

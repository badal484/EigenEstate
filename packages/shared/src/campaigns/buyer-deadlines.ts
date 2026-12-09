/**
 * Buyer deadline reminders (ADR 0073): the deadline kinds that are the buyer's own job, and the
 * one sentence the buyer is told for each. The "Buyer deadline reminders" journey puts the
 * sentence into the shared `deadline_due_*` templates as {{task}}, so one template per timing
 * serves every kind (four WhatsApp templates to approve, not one per kind).
 *
 * Instalments are not here: the "Payment reminders" journey is their one buyer reminder path.
 * "Other" deadlines are not here either: their titles are written for the team.
 */
export const BUYER_DEADLINE_KINDS = [
  "TDS_DEPOSIT",
  "TDS_CERTIFICATE",
  "REGISTRATION",
  "POSSESSION",
  "LOAN_SANCTION_EXPIRY",
  "RENT_LOCK_IN_END",
  "RENT_NOTICE",
  "RENT_RENEWAL",
] as const;
export type BuyerDeadlineKind = (typeof BUYER_DEADLINE_KINDS)[number];

export function isBuyerDeadlineKind(kind: string): kind is BuyerDeadlineKind {
  return (BUYER_DEADLINE_KINDS as readonly string[]).includes(kind);
}

/** What the buyer is asked to do (or told) before the date, in English and Hindi. */
export const BUYER_DEADLINE_TASK: Record<BuyerDeadlineKind, { en: string; hi: string }> = {
  TDS_DEPOSIT: {
    en: "Please deposit the TDS you deducted on your property payment with the Income Tax Department.",
    hi: "कृपया अपने संपत्ति भुगतान पर काटा गया TDS आयकर विभाग में जमा करें।",
  },
  TDS_CERTIFICATE: {
    en: "Please download your TDS certificate and give it to the seller.",
    hi: "कृपया अपना TDS प्रमाणपत्र डाउनलोड करके विक्रेता को दें।",
  },
  REGISTRATION: {
    en: "Please present your agreement for registration at the sub-registrar office.",
    hi: "कृपया अपना अनुबंध उप-पंजीयक कार्यालय में पंजीकरण के लिए प्रस्तुत करें।",
  },
  POSSESSION: {
    en: "Possession of your home is due on this date as per your agreement.",
    hi: "आपके अनुबंध के अनुसार इस तारीख तक आपके घर का कब्ज़ा देय है।",
  },
  LOAN_SANCTION_EXPIRY: {
    en: "Your home loan sanction letter expires on this date. Please contact your bank if you still need the loan.",
    hi: "आपका होम लोन स्वीकृति पत्र इस तारीख को समाप्त हो रहा है। यदि आपको अभी भी लोन चाहिए तो कृपया अपने बैंक से संपर्क करें।",
  },
  RENT_LOCK_IN_END: {
    en: "The lock-in period of your rent agreement ends on this date.",
    hi: "आपके किराया अनुबंध की लॉक-इन अवधि इस तारीख को समाप्त हो रही है।",
  },
  RENT_NOTICE: {
    en: "This is the last day to give notice under your rent agreement.",
    hi: "आपके किराया अनुबंध के तहत नोटिस देने का यह अंतिम दिन है।",
  },
  RENT_RENEWAL: {
    en: "Your rent agreement ends on this date. Please tell us if you want to renew it.",
    hi: "आपका किराया अनुबंध इस तारीख को समाप्त हो रहा है। यदि आप इसे नवीनीकृत करना चाहते हैं तो कृपया हमें बताएँ।",
  },
};

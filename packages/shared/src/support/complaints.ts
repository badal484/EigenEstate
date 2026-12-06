/**
 * Serious complaint words in every supported language. A message that contains one is flagged
 * HIGH to managers at once (complaints register). Matching is on lower-cased text; the advisor
 * never argues, gives no legal advice, promises nothing and hands over.
 */
export const COMPLAINT_FLAGS = [
  "LEGAL_ACTION",
  "LAWYER",
  "RERA_COMPLAINT",
  "CONSUMER_COURT",
  "POLICE",
  "COURT",
] as const;
export type ComplaintFlag = (typeof COMPLAINT_FLAGS)[number];

const TERMS: Record<ComplaintFlag, string[]> = {
  LEGAL_ACTION: [
    "legal action",
    "legal notice",
    "sue you",
    "sue the",
    "take you to court",
    "कानूनी कार्रवाई",
    "कानूनी कार्यवाही",
    "लीगल नोटिस",
    "कानूनी नोटिस",
    "kanooni karyavahi",
    "legal karyavahi",
    "कायदेशीर कारवाई",
    "કાનૂની કાર્યવાહી",
    "சட்ட நடவடிக்கை",
    "చట్టపరమైన చర్య",
    "ಕಾನೂನು ಕ್ರಮ",
    "আইনি ব্যবস্থা",
    "നിയമനടപടി",
    "ਕਾਨੂੰਨੀ ਕਾਰਵਾਈ",
    "ଆଇନଗତ କାର୍ଯ୍ୟାନୁଷ୍ଠାନ",
  ],
  LAWYER: [
    "my lawyer",
    "advocate",
    "वकील",
    "vakil",
    "वकिल",
    "વકીલ",
    "வழக்கறிஞர்",
    "న్యాయవాది",
    "ವಕೀಲ",
    "উকিল",
    "വക്കീൽ",
    "ਵਕੀਲ",
    "ଓକିଲ",
  ],
  RERA_COMPLAINT: [
    "rera complaint",
    "complain to rera",
    "complaint with rera",
    "complaint to rera",
    "रेरा",
    "rera me shikayat",
    "रेरा में शिकायत",
    "महारेरा",
    "maharera",
  ],
  CONSUMER_COURT: [
    "consumer court",
    "consumer forum",
    "consumer commission",
    "उपभोक्ता अदालत",
    "उपभोक्ता फोरम",
    "ग्राहक न्यायालय",
    "ग्राहक मंच",
    "ગ્રાહક અદાલત",
    "நுகர்வோர் நீதிமன்றம்",
    "వినియోగదారుల కోర్టు",
    "ಗ್ರಾಹಕ ನ್ಯಾಯಾಲಯ",
    "ভোক্তা আদালত",
    "ഉപഭോക്തൃ കോടതി",
    "ਖਪਤਕਾਰ ਅਦਾਲਤ",
    "ଉପଭୋକ୍ତା ଅଦାଲତ",
  ],
  POLICE: [
    "police",
    " fir ",
    "पुलिस",
    "एफआईआर",
    "पोलीस",
    "પોલીસ",
    "காவல்",
    "போலீஸ்",
    "పోలీసు",
    "ಪೊಲೀಸ್",
    "পুলিশ",
    "പോലീസ്",
    "ਪੁਲਿਸ",
    "ପୋଲିସ",
  ],
  COURT: [
    "court case",
    "in court",
    "अदालत",
    "कोर्ट",
    "न्यायालय",
    "કોર્ટ",
    "நீதிமன்றம்",
    "కోర్టు",
    "ನ್ಯಾಯಾಲಯ",
    "আদালত",
    "കോടതി",
    "ਅਦਾਲਤ",
    "କୋର୍ଟ",
  ],
};

/** The serious-complaint flags found in a message (empty: none). */
export function complaintFlags(text: string): ComplaintFlag[] {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  return COMPLAINT_FLAGS.filter((flag) =>
    TERMS[flag].some((term) => t.includes(term.toLowerCase())),
  );
}

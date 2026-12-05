/**
 * Words that opt a customer OUT of (or back IN to) marketing messages when they send them
 * as a WhatsApp or SMS reply. Easy to extend: add words to the lists below (lower case;
 * the matcher ignores case, extra spaces and trailing punctuation).
 *
 * The whole reply must be one of these words or phrases, so a sentence that merely contains
 * "stop" (for example "don't stop sending prices") is not treated as an opt-out. A person
 * reviews unclear replies in the inbox.
 */
export const OPT_OUT_WORDS: readonly string[] = [
  // English
  "stop",
  "unsubscribe",
  "stop all",
  "opt out",
  "optout",
  "cancel",
  "end",
  "quit",
  "remove me",
  // Hindi (Latin and Devanagari)
  "band karo",
  "band kro",
  "bandh karo",
  "band",
  "बंद करो",
  "बंद",
  "रोको",
  "मत भेजो",
  // Marathi
  "nako",
  "band kara",
  "नको",
  "बंद करा",
  // Gujarati
  "bandh karo",
  "બંધ કરો",
  "બંધ",
  // Tamil
  "நிறுத்து",
  "நிறுத்தவும்",
  // Telugu
  "ఆపు",
  "ఆపండి",
  // Kannada
  "ನಿಲ್ಲಿಸಿ",
  // Bengali
  "বন্ধ করুন",
  "বন্ধ",
  // Malayalam
  "നിർത്തുക",
  // Punjabi
  "ਬੰਦ ਕਰੋ",
  "ਬੰਦ",
  // Odia
  "ବନ୍ଦ କର",
];

export const OPT_IN_WORDS: readonly string[] = [
  "start",
  "subscribe",
  "unstop",
  "resume",
  "shuru karo",
  "shuru kro",
  "chalu karo",
  "शुरू करो",
  "शुरू",
  "सुरू करा",
  "chalu kara",
  "શરૂ કરો",
  "தொடங்கு",
  "ప్రారంభించు",
  "ಪ್ರಾರಂಭಿಸಿ",
  "শুরু করুন",
  "ആരംഭിക്കുക",
  "ਸ਼ੁਰੂ ਕਰੋ",
  "ଆରମ୍ଭ କର",
];

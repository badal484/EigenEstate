import type { Locale } from "./locales.ts";

/**
 * Speakable text: amounts, dates, times, phone numbers and registration numbers written the
 * way a person says them on a call, in the caller's language. The voice gateway adds these
 * next to each value in a tool result (`totalMinor` -> `totalSpoken`) so the voice advisor
 * never reads "1,25,00,000" digit by digit.
 *
 * English and Hindi are complete (every number in words). For the other languages the
 * lakh/crore/thousand words are given and smaller numbers stay as digits, which the speech
 * engine reads in that language. Those are marked "needs-review" for a native speaker.
 */
export const SPEAKABLE_STATUS: Record<Locale, "complete" | "needs-review"> = {
  en: "complete",
  hi: "complete",
  mr: "needs-review",
  gu: "needs-review",
  ta: "needs-review",
  te: "needs-review",
  kn: "needs-review",
  bn: "needs-review",
  ml: "needs-review",
  pa: "needs-review",
  or: "needs-review",
};

const EN_ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const EN_TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

/** Hindi has its own word for every number from 1 to 99. */
const HI_0_99 = (
  "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस " +
  "बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस " +
  "पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस " +
  "सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ " +
  "इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर " +
  "पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी " +
  "अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे"
).split(" ");

interface Words {
  crore: string;
  lakh: string;
  thousand: string;
  hundred: string;
  rupees: string;
  paise: string;
  /** Digit names 0-9, for phone numbers and codes. */
  digits: string[];
  plus: string;
  slash: string;
  dash: string;
}

const WORDS: Record<Locale, Words> = {
  en: {
    crore: "crore",
    lakh: "lakh",
    thousand: "thousand",
    hundred: "hundred",
    rupees: "rupees",
    paise: "paise",
    digits: EN_ONES.slice(0, 10),
    plus: "plus",
    slash: "slash",
    dash: "dash",
  },
  hi: {
    crore: "करोड़",
    lakh: "लाख",
    thousand: "हज़ार",
    hundred: "सौ",
    rupees: "रुपये",
    paise: "पैसे",
    digits: HI_0_99.slice(0, 10),
    plus: "प्लस",
    slash: "स्लैश",
    dash: "डैश",
  },
  mr: {
    crore: "कोटी",
    lakh: "लाख",
    thousand: "हजार",
    hundred: "शे",
    rupees: "रुपये",
    paise: "पैसे",
    digits: "शून्य एक दोन तीन चार पाच सहा सात आठ नऊ".split(" "),
    plus: "प्लस",
    slash: "स्लॅश",
    dash: "डॅश",
  },
  gu: {
    crore: "કરોડ",
    lakh: "લાખ",
    thousand: "હજાર",
    hundred: "સો",
    rupees: "રૂપિયા",
    paise: "પૈસા",
    digits: "શૂન્ય એક બે ત્રણ ચાર પાંચ છ સાત આઠ નવ".split(" "),
    plus: "પ્લસ",
    slash: "સ્લેશ",
    dash: "ડેશ",
  },
  ta: {
    crore: "கோடி",
    lakh: "லட்சம்",
    thousand: "ஆயிரம்",
    hundred: "நூறு",
    rupees: "ரூபாய்",
    paise: "பைசா",
    digits: "பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது".split(" "),
    plus: "பிளஸ்",
    slash: "ஸ்லாஷ்",
    dash: "டேஷ்",
  },
  te: {
    crore: "కోట్లు",
    lakh: "లక్షలు",
    thousand: "వేలు",
    hundred: "వందలు",
    rupees: "రూపాయలు",
    paise: "పైసలు",
    digits: "సున్నా ఒకటి రెండు మూడు నాలుగు ఐదు ఆరు ఏడు ఎనిమిది తొమ్మిది".split(" "),
    plus: "ప్లస్",
    slash: "స్లాష్",
    dash: "డాష్",
  },
  kn: {
    crore: "ಕೋಟಿ",
    lakh: "ಲಕ್ಷ",
    thousand: "ಸಾವಿರ",
    hundred: "ನೂರು",
    rupees: "ರೂಪಾಯಿ",
    paise: "ಪೈಸೆ",
    digits: "ಸೊನ್ನೆ ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು ಆರು ಏಳು ಎಂಟು ಒಂಬತ್ತು".split(" "),
    plus: "ಪ್ಲಸ್",
    slash: "ಸ್ಲ್ಯಾಶ್",
    dash: "ಡ್ಯಾಶ್",
  },
  bn: {
    crore: "কোটি",
    lakh: "লাখ",
    thousand: "হাজার",
    hundred: "শো",
    rupees: "টাকা",
    paise: "পয়সা",
    digits: "শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয়".split(" "),
    plus: "প্লাস",
    slash: "স্ল্যাশ",
    dash: "ড্যাশ",
  },
  ml: {
    crore: "കോടി",
    lakh: "ലക്ഷം",
    thousand: "ആയിരം",
    hundred: "നൂറ്",
    rupees: "രൂപ",
    paise: "പൈസ",
    digits: "പൂജ്യം ഒന്ന് രണ്ട് മൂന്ന് നാല് അഞ്ച് ആറ് ഏഴ് എട്ട് ഒമ്പത്".split(" "),
    plus: "പ്ലസ്",
    slash: "സ്ലാഷ്",
    dash: "ഡാഷ്",
  },
  pa: {
    crore: "ਕਰੋੜ",
    lakh: "ਲੱਖ",
    thousand: "ਹਜ਼ਾਰ",
    hundred: "ਸੌ",
    rupees: "ਰੁਪਏ",
    paise: "ਪੈਸੇ",
    digits: "ਸਿਫ਼ਰ ਇੱਕ ਦੋ ਤਿੰਨ ਚਾਰ ਪੰਜ ਛੇ ਸੱਤ ਅੱਠ ਨੌਂ".split(" "),
    plus: "ਪਲੱਸ",
    slash: "ਸਲੈਸ਼",
    dash: "ਡੈਸ਼",
  },
  or: {
    crore: "କୋଟି",
    lakh: "ଲକ୍ଷ",
    thousand: "ହଜାର",
    hundred: "ଶହ",
    rupees: "ଟଙ୍କା",
    paise: "ପଇସା",
    digits: "ଶୂନ ଏକ ଦୁଇ ତିନି ଚାରି ପାଞ୍ଚ ଛଅ ସାତ ଆଠ ନଅ".split(" "),
    plus: "ପ୍ଲସ",
    slash: "ସ୍ଲାସ",
    dash: "ଡାସ",
  },
};

const wordsFor = (locale: string): Words => WORDS[locale as Locale] ?? WORDS.en;

/** 0-99 in words (English and Hindi) or digits (other languages). */
function under100(n: number, locale: string): string {
  if (locale === "hi") return HI_0_99[n]!;
  if (locale === "en") {
    if (n < 20) return EN_ONES[n]!;
    const t = EN_TENS[Math.floor(n / 10)]!;
    return n % 10 ? `${t}-${EN_ONES[n % 10]}` : t;
  }
  return String(n);
}

/** 1-999. */
function under1000(n: number, locale: string): string {
  if (locale !== "en" && locale !== "hi") return String(n);
  const w = wordsFor(locale);
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${under100(h, locale)} ${w.hundred}`);
  if (rest) parts.push(under100(rest, locale));
  return parts.join(" ");
}

/** A whole number in the Indian system: crore, lakh, thousand. */
export function speakNumber(value: bigint | number, locale: string): string {
  let n = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
  if (n < 0n) return `minus ${speakNumber(-n, locale)}`;
  if (n === 0n) return locale === "en" || locale === "hi" ? under100(0, locale) : "0";
  const w = wordsFor(locale);
  const parts: string[] = [];
  const crore = n / 10_000_000n;
  n %= 10_000_000n;
  if (crore > 0n) parts.push(`${speakNumber(crore, locale)} ${w.crore}`);
  const lakh = Number(n / 100_000n);
  n %= 100_000n;
  if (lakh) parts.push(`${under100(lakh, locale)} ${w.lakh}`);
  const thousand = Number(n / 1000n);
  n %= 1000n;
  if (thousand) parts.push(`${under100(thousand, locale)} ${w.thousand}`);
  if (n > 0n) parts.push(under1000(Number(n), locale));
  return parts.join(" ");
}

/** An amount in paise, e.g. 1250000000 -> "one crore twenty-five lakh rupees". */
export function speakMoney(minor: bigint | string, locale: string): string {
  const value = typeof minor === "string" ? BigInt(minor) : minor;
  const w = wordsFor(locale);
  const abs = value < 0n ? -value : value;
  const rupees = abs / 100n;
  const paise = Number(abs % 100n);
  const sign = value < 0n ? "minus " : "";
  const main = `${sign}${speakNumber(rupees, locale)} ${w.rupees}`;
  if (!paise) return main;
  const and = locale === "en" ? " and " : locale === "hi" ? " और " : " ";
  return `${main}${and}${speakNumber(paise, locale)} ${w.paise}`;
}

function ordinalEn(day: number): string {
  const rem100 = day % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${day}th`;
  return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/**
 * Weekday (Sunday first) and month names per language, fixed here rather than taken from
 * the runtime's ICU data, which differs between Node versions. English and Hindi are
 * checked; the others are marked for review by a native speaker.
 */
const WEEKDAYS: Record<string, readonly string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  mr: ["रविवार", "सोमवार", "मंगळवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  gu: ["રવિવાર", "સોમવાર", "મંગળવાર", "બુધવાર", "ગુરુવાર", "શુક્રવાર", "શનિવાર"],
  ta: [
    "ஞாயிற்றுக்கிழமை",
    "திங்கட்கிழமை",
    "செவ்வாய்க்கிழமை",
    "புதன்கிழமை",
    "வியாழக்கிழமை",
    "வெள்ளிக்கிழமை",
    "சனிக்கிழமை",
  ],
  te: ["ఆదివారం", "సోమవారం", "మంగళవారం", "బుధవారం", "గురువారం", "శుక్రవారం", "శనివారం"],
  kn: ["ಭಾನುವಾರ", "ಸೋಮವಾರ", "ಮಂಗಳವಾರ", "ಬುಧವಾರ", "ಗುರುವಾರ", "ಶುಕ್ರವಾರ", "ಶನಿವಾರ"],
  bn: ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"],
  ml: ["ഞായറാഴ്ച", "തിങ്കളാഴ്ച", "ചൊവ്വാഴ്ച", "ബുധനാഴ്ച", "വ്യാഴാഴ്ച", "വെള്ളിയാഴ്ച", "ശനിയാഴ്ച"],
  pa: ["ਐਤਵਾਰ", "ਸੋਮਵਾਰ", "ਮੰਗਲਵਾਰ", "ਬੁੱਧਵਾਰ", "ਵੀਰਵਾਰ", "ਸ਼ੁੱਕਰਵਾਰ", "ਸ਼ਨੀਵਾਰ"],
  or: ["ରବିବାର", "ସୋମବାର", "ମଙ୍ଗଳବାର", "ବୁଧବାର", "ଗୁରୁବାର", "ଶୁକ୍ରବାର", "ଶନିବାର"],
};
const MONTHS: Record<string, readonly string[]> = {
  en: [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ],
  hi: [
    "जनवरी",
    "फ़रवरी",
    "मार्च",
    "अप्रैल",
    "मई",
    "जून",
    "जुलाई",
    "अगस्त",
    "सितंबर",
    "अक्टूबर",
    "नवंबर",
    "दिसंबर",
  ],
  mr: [
    "जानेवारी",
    "फेब्रुवारी",
    "मार्च",
    "एप्रिल",
    "मे",
    "जून",
    "जुलै",
    "ऑगस्ट",
    "सप्टेंबर",
    "ऑक्टोबर",
    "नोव्हेंबर",
    "डिसेंबर",
  ],
  gu: [
    "જાન્યુઆરી",
    "ફેબ્રુઆરી",
    "માર્ચ",
    "એપ્રિલ",
    "મે",
    "જૂન",
    "જુલાઈ",
    "ઑગસ્ટ",
    "સપ્ટેમ્બર",
    "ઑક્ટોબર",
    "નવેમ્બર",
    "ડિસેમ્બર",
  ],
  ta: [
    "ஜனவரி",
    "பிப்ரவரி",
    "மார்ச்",
    "ஏப்ரல்",
    "மே",
    "ஜூன்",
    "ஜூலை",
    "ஆகஸ்ட்",
    "செப்டம்பர்",
    "அக்டோபர்",
    "நவம்பர்",
    "டிசம்பர்",
  ],
  te: [
    "జనవరి",
    "ఫిబ్రవరి",
    "మార్చి",
    "ఏప్రిల్",
    "మే",
    "జూన్",
    "జులై",
    "ఆగస్టు",
    "సెప్టెంబర్",
    "అక్టోబర్",
    "నవంబర్",
    "డిసెంబర్",
  ],
  kn: [
    "ಜನವರಿ",
    "ಫೆಬ್ರವರಿ",
    "ಮಾರ್ಚ್",
    "ಏಪ್ರಿಲ್",
    "ಮೇ",
    "ಜೂನ್",
    "ಜುಲೈ",
    "ಆಗಸ್ಟ್",
    "ಸೆಪ್ಟೆಂಬರ್",
    "ಅಕ್ಟೋಬರ್",
    "ನವೆಂಬರ್",
    "ಡಿಸೆಂಬರ್",
  ],
  bn: [
    "জানুয়ারি",
    "ফেব্রুয়ারি",
    "মার্চ",
    "এপ্রিল",
    "মে",
    "জুন",
    "জুলাই",
    "আগস্ট",
    "সেপ্টেম্বর",
    "অক্টোবর",
    "নভেম্বর",
    "ডিসেম্বর",
  ],
  ml: [
    "ജനുവരി",
    "ഫെബ്രുവരി",
    "മാർച്ച്",
    "ഏപ്രിൽ",
    "മേയ്",
    "ജൂൺ",
    "ജൂലൈ",
    "ഓഗസ്റ്റ്",
    "സെപ്റ്റംബർ",
    "ഒക്ടോബർ",
    "നവംബർ",
    "ഡിസംബർ",
  ],
  pa: [
    "ਜਨਵਰੀ",
    "ਫ਼ਰਵਰੀ",
    "ਮਾਰਚ",
    "ਅਪ੍ਰੈਲ",
    "ਮਈ",
    "ਜੂਨ",
    "ਜੁਲਾਈ",
    "ਅਗਸਤ",
    "ਸਤੰਬਰ",
    "ਅਕਤੂਬਰ",
    "ਨਵੰਬਰ",
    "ਦਸੰਬਰ",
  ],
  or: [
    "ଜାନୁଆରୀ",
    "ଫେବୃଆରୀ",
    "ମାର୍ଚ୍ଚ",
    "ଅପ୍ରେଲ",
    "ମଇ",
    "ଜୁନ",
    "ଜୁଲାଇ",
    "ଅଗଷ୍ଟ",
    "ସେପ୍ଟେମ୍ବର",
    "ଅକ୍ଟୋବର",
    "ନଭେମ୍ବର",
    "ଡିସେମ୍ବର",
  ],
};

/** A calendar date (YYYY-MM-DD). The year is said only when it is not this year. */
export function speakDate(ymd: string, locale: string, now: Date = new Date()): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const lang = WEEKDAYS[locale] ? locale : "en";
  const weekday = WEEKDAYS[lang]![date.getUTCDay()]!;
  const month = MONTHS[lang]![m - 1]!;
  const thisYear = Number(
    new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", year: "numeric" }).format(now),
  );
  const withYear = y !== thisYear;
  if (lang === "en") {
    return `${weekday} the ${ordinalEn(d)} of ${month}${withYear ? ` ${y}` : ""}`;
  }
  if (lang === "hi") {
    return `${weekday}, ${HI_0_99[d]} ${month}${withYear ? ` ${speakNumber(y, "hi")}` : ""}`;
  }
  // Needs review: "weekday, day month [year]" with digits, which the speech engine reads.
  return `${weekday}, ${d} ${month}${withYear ? ` ${y}` : ""}`;
}

function hindiHour(h12: number): string {
  return HI_0_99[h12]!;
}

/** A time of day (24-hour clock, India time). */
export function speakTime(hour: number, minute: number, locale: string): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  if (locale === "en") {
    if (hour === 12 && minute === 0) return "12 noon";
    if (hour === 0 && minute === 0) return "12 midnight";
    const period =
      hour >= 5 && hour < 12
        ? "in the morning"
        : hour >= 12 && hour < 17
          ? "in the afternoon"
          : hour >= 17 && hour < 21
            ? "in the evening"
            : "at night";
    const clock = minute ? `${h12}:${String(minute).padStart(2, "0")}` : String(h12);
    return `${clock} ${period}`;
  }
  if (locale === "hi") {
    const period =
      hour >= 4 && hour < 12
        ? "सुबह"
        : hour >= 12 && hour < 16
          ? "दोपहर"
          : hour >= 16 && hour < 20
            ? "शाम"
            : "रात";
    const next = h12 === 12 ? 1 : h12 + 1;
    let clock: string;
    if (minute === 0) clock = `${hindiHour(h12)} बजे`;
    else if (minute === 15) clock = `सवा ${hindiHour(h12)} बजे`;
    else if (minute === 30)
      clock = h12 === 1 ? "डेढ़ बजे" : h12 === 2 ? "ढाई बजे" : `साढ़े ${hindiHour(h12)} बजे`;
    else if (minute === 45) clock = `पौने ${hindiHour(next)} बजे`;
    else clock = `${hindiHour(h12)} बजकर ${HI_0_99[minute]} मिनट`;
    return `${period} ${clock}`;
  }
  const clock = minute ? `${h12}:${String(minute).padStart(2, "0")}` : String(h12);
  const t = TIME_WORDS[locale as Locale] ?? TIME_WORDS.mr!;
  const period =
    hour >= 5 && hour < 12 ? 0 : hour >= 12 && hour < 16 ? 1 : hour >= 16 && hour < 20 ? 2 : 3;
  return `${t.periods[period]} ${t.at.replace("{h}", clock)}`;
}

/** Times of day for the languages other than English and Hindi (needs review). */
const TIME_WORDS: Partial<
  Record<Locale, { periods: [string, string, string, string]; at: string }>
> = {
  mr: { periods: ["सकाळी", "दुपारी", "संध्याकाळी", "रात्री"], at: "{h} वाजता" },
  gu: { periods: ["સવારે", "બપોરે", "સાંજે", "રાત્રે"], at: "{h} વાગ્યે" },
  ta: { periods: ["காலை", "மதியம்", "மாலை", "இரவு"], at: "{h} மணிக்கு" },
  te: { periods: ["ఉదయం", "మధ్యాహ్నం", "సాయంత్రం", "రాత్రి"], at: "{h} గంటలకు" },
  kn: { periods: ["ಬೆಳಿಗ್ಗೆ", "ಮಧ್ಯಾಹ್ನ", "ಸಂಜೆ", "ರಾತ್ರಿ"], at: "{h} ಗಂಟೆಗೆ" },
  bn: { periods: ["সকাল", "দুপুর", "সন্ধ্যা", "রাত"], at: "{h}টায়" },
  ml: { periods: ["രാവിലെ", "ഉച്ചയ്ക്ക്", "വൈകുന്നേരം", "രാത്രി"], at: "{h} മണിക്ക്" },
  pa: { periods: ["ਸਵੇਰੇ", "ਦੁਪਹਿਰ", "ਸ਼ਾਮ", "ਰਾਤ"], at: "{h} ਵਜੇ" },
  or: { periods: ["ସକାଳ", "ଅପରାହ୍ନ", "ସନ୍ଧ୍ୟା", "ରାତି"], at: "{h}ଟାରେ" },
};

/** A moment (ISO timestamp), said in India time: "Saturday the 12th of December at 11 in the morning". */
export function speakDateTime(iso: string, locale: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const ymd = `${get("year")}-${get("month")}-${get("day")}`;
  const date = speakDate(ymd, locale, now);
  const time = speakTime(Number(get("hour")), Number(get("minute")), locale);
  const at_ = locale === "en" ? " at " : locale === "hi" ? ", " : ", ";
  return `${date}${at_}${time}`;
}

/**
 * A phone number read in groups: +919876543210 -> "plus nine one, nine eight seven six five,
 * four three two one zero".
 */
export function speakPhone(e164: string, locale: string): string {
  const w = wordsFor(locale);
  const digits = e164.replace(/\D/g, "");
  const say = (s: string) => [...s].map((c) => w.digits[Number(c)]).join(" ");
  const groups: string[] = [];
  let rest = digits;
  if (e164.startsWith("+91") && digits.length === 12) {
    groups.push(`${w.plus} ${say("91")}`);
    rest = digits.slice(2);
    groups.push(say(rest.slice(0, 5)), say(rest.slice(5)));
  } else {
    if (e164.startsWith("+")) groups.push(w.plus);
    for (let i = 0; i < rest.length; i += 4) groups.push(say(rest.slice(i, i + 4)));
  }
  return groups.join(", ");
}

/**
 * A registration number (RERA) read character by character: letters by name, digits as
 * words, "/" and "-" by name, groups separated by pauses.
 */
export function speakCode(code: string, locale: string): string {
  const w = wordsFor(locale);
  return code
    .trim()
    .split(/([/-])/)
    .filter(Boolean)
    .map((part) => {
      if (part === "/") return w.slash;
      if (part === "-") return w.dash;
      return [...part]
        .filter((c) => /[A-Za-z0-9]/.test(c))
        .map((c) => (/\d/.test(c) ? w.digits[Number(c)] : c.toUpperCase()))
        .join(" ");
    })
    .join(", ");
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Adds a spoken version next to each amount, date, moment, phone number and RERA number in a
 * tool result: `totalMinor` -> `totalSpoken`, `date` -> `dateSpoken`, `reraNumber` ->
 * `reraNumberSpoken`. The original values stay (the grounding check reads them).
 */
export function addSpeakable<T>(value: T, locale: string, now: Date = new Date()): T {
  if (Array.isArray(value)) return value.map((v) => addSpeakable(v, locale, now)) as T;
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = addSpeakable(v, locale, now);
    if (typeof v !== "string" || key.endsWith("Spoken")) continue;
    let spoken: string | null = null;
    let name = `${key}Spoken`;
    if (key.endsWith("Minor") && /^-?\d+$/.test(v)) {
      spoken = speakMoney(v, locale);
      name = `${key.slice(0, -"Minor".length)}Spoken`;
    } else if (YMD.test(v)) spoken = speakDate(v, locale, now);
    else if (ISO_MOMENT.test(v)) spoken = speakDateTime(v, locale, now);
    else if (E164.test(v)) spoken = speakPhone(v, locale);
    else if (/rera/i.test(key) && /[A-Za-z0-9]/.test(v)) spoken = speakCode(v, locale);
    if (spoken !== null) out[name] = spoken;
  }
  return out as T;
}

const SQFT_LABEL: Record<string, string> = {
  en: "square feet",
  hi: "वर्ग फुट",
  mr: "चौरस फूट",
  gu: "ચોરસ ફૂટ",
  ta: "சதுர அடி",
  te: "చదరపు అడుగులు",
  kn: "ಚದರ ಅಡಿ",
  bn: "বর্গফুট",
  ml: "ചതുരശ്ര അടി",
  pa: "ਵਰਗ ਫੁੱਟ",
  or: "ବର୍ଗ ଫୁଟ",
};

/**
 * Formats an agent sentence for natural speech before TTS: expands abbreviations (`BHK`,
 * `RERA`, `OC`, `EMI`, `sq ft`) and ₹ amounts written in digits so TTS reads them naturally.
 */
export function prepareSpeakableSentence(text: string, locale: string): string {
  const sqft = SQFT_LABEL[locale] ?? "square feet";
  let out = text
    .replace(/\b(\d+)\s*BHK\b/gi, "$1 B H K")
    .replace(/\bBHK\b/gi, "B H K")
    .replace(/\bRERA\b/g, "R E R A")
    .replace(/\bEMI\b/g, "E M I")
    .replace(/\bOC\b/g, "O C")
    .replace(/\bCC\b/g, "C C")
    .replace(/\bsq\.?\s*ft\.?\b/gi, sqft);
  out = out.replace(
    /₹\s*([\d,]+(?:\.\d+)?)\s*(crore|lakh|cr|L)?/gi,
    (_m, numStr: string, unit?: string) => {
      const clean = Number(numStr.replace(/,/g, ""));
      if (!Number.isFinite(clean)) return _m;
      const u = unit?.toLowerCase();
      if (u === "crore" || u === "cr")
        return speakMoney(String(Math.round(clean * 10_000_000 * 100)), locale);
      if (u === "lakh" || u === "l")
        return speakMoney(String(Math.round(clean * 100_000 * 100)), locale);
      return speakMoney(String(Math.round(clean * 100)), locale);
    },
  );
  return out.replace(/\s+/g, " ").trim();
}

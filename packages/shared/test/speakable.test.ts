import { describe, expect, it } from "vitest";
import {
  addSpeakable,
  LOCALE_CODES,
  SPEAKABLE_STATUS,
  speakCode,
  speakDate,
  speakDateTime,
  speakMoney,
  speakNumber,
  speakPhone,
  speakTime,
} from "../src/index.ts";

const now = new Date("2026-12-05T10:00:00Z");

describe("English (complete)", () => {
  it.each([
    [0n, "zero"],
    [7n, "seven"],
    [15n, "fifteen"],
    [42n, "forty-two"],
    [100n, "one hundred"],
    [999n, "nine hundred ninety-nine"],
    [1000n, "one thousand"],
    [1234n, "one thousand two hundred thirty-four"],
    [100000n, "one lakh"],
    [2550000n, "twenty-five lakh fifty thousand"],
    [10000000n, "one crore"],
    [12500000n, "one crore twenty-five lakh"],
    [1500000000n, "one hundred fifty crore"],
  ])("number %s", (n, words) => expect(speakNumber(n, "en")).toBe(words));

  it.each([
    ["1250000000", "one crore twenty-five lakh rupees"],
    ["755012300", "seventy-five lakh fifty thousand one hundred twenty-three rupees"],
    ["4500000", "forty-five thousand rupees"],
    ["10050", "one hundred rupees and fifty paise"],
  ])("money %s", (m, words) => expect(speakMoney(m, "en")).toBe(words));

  it("dates, times and moments", () => {
    expect(speakDate("2026-12-12", "en", now)).toBe("Saturday the 12th of December");
    expect(speakDate("2026-12-01", "en", now)).toBe("Tuesday the 1st of December");
    expect(speakDate("2026-12-22", "en", now)).toBe("Tuesday the 22nd of December");
    expect(speakDate("2026-12-13", "en", now)).toBe("Sunday the 13th of December");
    expect(speakDate("2027-01-03", "en", now)).toBe("Sunday the 3rd of January 2027");
    expect(speakTime(11, 0, "en")).toBe("11 in the morning");
    expect(speakTime(12, 0, "en")).toBe("12 noon");
    expect(speakTime(16, 30, "en")).toBe("4:30 in the afternoon");
    expect(speakTime(18, 15, "en")).toBe("6:15 in the evening");
    expect(speakTime(21, 0, "en")).toBe("9 at night");
    expect(speakDateTime("2026-12-12T05:30:00Z", "en", now)).toBe(
      "Saturday the 12th of December at 11 in the morning",
    );
  });

  it("phone numbers in groups and codes character by character", () => {
    expect(speakPhone("+919876543210", "en")).toBe(
      "plus nine one, nine eight seven six five, four three two one zero",
    );
    expect(speakCode("P52100012345", "en")).toBe(
      "P five two one zero zero zero one two three four five",
    );
    expect(speakCode("PRM/KA/RERA/1251", "en")).toBe(
      "P R M, slash, K A, slash, R E R A, slash, one two five one",
    );
  });
});

describe("Hindi (complete)", () => {
  it.each([
    [0n, "शून्य"],
    [5n, "पाँच"],
    [19n, "उन्नीस"],
    [45n, "पैंतालीस"],
    [99n, "निन्यानवे"],
    [100n, "एक सौ"],
    [250n, "दो सौ पचास"],
    [1234n, "एक हज़ार दो सौ चौंतीस"],
    [100000n, "एक लाख"],
    [2550000n, "पच्चीस लाख पचास हज़ार"],
    [12500000n, "एक करोड़ पच्चीस लाख"],
    [1500000000n, "एक सौ पचास करोड़"],
  ])("number %s", (n, words) => expect(speakNumber(n, "hi")).toBe(words));

  it.each([
    ["1250000000", "एक करोड़ पच्चीस लाख रुपये"],
    ["755012300", "पचहत्तर लाख पचास हज़ार एक सौ तेईस रुपये"],
    ["10050", "एक सौ रुपये और पचास पैसे"],
  ])("money %s", (m, words) => expect(speakMoney(m, "hi")).toBe(words));

  it("dates and times the way people say them", () => {
    expect(speakDate("2026-12-12", "hi", now)).toBe("शनिवार, बारह दिसंबर");
    expect(speakTime(11, 0, "hi")).toBe("सुबह ग्यारह बजे");
    expect(speakTime(16, 30, "hi")).toBe("शाम साढ़े चार बजे");
    expect(speakTime(13, 30, "hi")).toBe("दोपहर डेढ़ बजे");
    expect(speakTime(14, 30, "hi")).toBe("दोपहर ढाई बजे");
    expect(speakTime(10, 15, "hi")).toBe("सुबह सवा दस बजे");
    expect(speakTime(10, 45, "hi")).toBe("सुबह पौने ग्यारह बजे");
    expect(speakTime(12, 45, "hi")).toBe("दोपहर पौने एक बजे");
    expect(speakTime(19, 10, "hi")).toBe("शाम सात बजकर दस मिनट");
    expect(speakDateTime("2026-12-12T05:30:00Z", "hi", now)).toBe(
      "शनिवार, बारह दिसंबर, सुबह ग्यारह बजे",
    );
    expect(speakPhone("+919876543210", "hi")).toBe(
      "प्लस नौ एक, नौ आठ सात छह पाँच, चार तीन दो एक शून्य",
    );
  });
});

/**
 * Other languages: lakh/crore words and digit names are given, smaller numbers stay as digits
 * (the speech engine reads them in the language). Marked "needs-review" for a native speaker;
 * this table documents today's output so a change is visible.
 */
const OTHERS: Record<string, string[]> = {
  mr: [
    "1 कोटी 25 लाख रुपये",
    "75 लाख 50 हजार 123 रुपये",
    "शनिवार, 12 डिसेंबर",
    "सकाळी 11 वाजता",
    "संध्याकाळी 4:30 वाजता",
    "प्लस नऊ एक, नऊ आठ सात सहा पाच, चार तीन दोन एक शून्य",
    "P पाच दोन एक शून्य शून्य शून्य एक दोन तीन चार पाच",
  ],
  gu: [
    "1 કરોડ 25 લાખ રૂપિયા",
    "75 લાખ 50 હજાર 123 રૂપિયા",
    "શનિવાર, 12 ડિસેમ્બર",
    "સવારે 11 વાગ્યે",
    "સાંજે 4:30 વાગ્યે",
    "પ્લસ નવ એક, નવ આઠ સાત છ પાંચ, ચાર ત્રણ બે એક શૂન્ય",
    "P પાંચ બે એક શૂન્ય શૂન્ય શૂન્ય એક બે ત્રણ ચાર પાંચ",
  ],
  ta: [
    "1 கோடி 25 லட்சம் ரூபாய்",
    "75 லட்சம் 50 ஆயிரம் 123 ரூபாய்",
    "சனிக்கிழமை, 12 டிசம்பர்",
    "காலை 11 மணிக்கு",
    "மாலை 4:30 மணிக்கு",
    "பிளஸ் ஒன்பது ஒன்று, ஒன்பது எட்டு ஏழு ஆறு ஐந்து, நான்கு மூன்று இரண்டு ஒன்று பூஜ்ஜியம்",
    "P ஐந்து இரண்டு ஒன்று பூஜ்ஜியம் பூஜ்ஜியம் பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து",
  ],
  te: [
    "1 కోట్లు 25 లక్షలు రూపాయలు",
    "75 లక్షలు 50 వేలు 123 రూపాయలు",
    "శనివారం, 12 డిసెంబర్",
    "ఉదయం 11 గంటలకు",
    "సాయంత్రం 4:30 గంటలకు",
    "ప్లస్ తొమ్మిది ఒకటి, తొమ్మిది ఎనిమిది ఏడు ఆరు ఐదు, నాలుగు మూడు రెండు ఒకటి సున్నా",
    "P ఐదు రెండు ఒకటి సున్నా సున్నా సున్నా ఒకటి రెండు మూడు నాలుగు ఐదు",
  ],
  kn: [
    "1 ಕೋಟಿ 25 ಲಕ್ಷ ರೂಪಾಯಿ",
    "75 ಲಕ್ಷ 50 ಸಾವಿರ 123 ರೂಪಾಯಿ",
    "ಶನಿವಾರ, 12 ಡಿಸೆಂಬರ್",
    "ಬೆಳಿಗ್ಗೆ 11 ಗಂಟೆಗೆ",
    "ಸಂಜೆ 4:30 ಗಂಟೆಗೆ",
    "ಪ್ಲಸ್ ಒಂಬತ್ತು ಒಂದು, ಒಂಬತ್ತು ಎಂಟು ಏಳು ಆರು ಐದು, ನಾಲ್ಕು ಮೂರು ಎರಡು ಒಂದು ಸೊನ್ನೆ",
    "P ಐದು ಎರಡು ಒಂದು ಸೊನ್ನೆ ಸೊನ್ನೆ ಸೊನ್ನೆ ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು",
  ],
  bn: [
    "1 কোটি 25 লাখ টাকা",
    "75 লাখ 50 হাজার 123 টাকা",
    "শনিবার, 12 ডিসেম্বর",
    "সকাল 11টায়",
    "সন্ধ্যা 4:30টায়",
    "প্লাস নয় এক, নয় আট সাত ছয় পাঁচ, চার তিন দুই এক শূন্য",
    "P পাঁচ দুই এক শূন্য শূন্য শূন্য এক দুই তিন চার পাঁচ",
  ],
  ml: [
    "1 കോടി 25 ലക്ഷം രൂപ",
    "75 ലക്ഷം 50 ആയിരം 123 രൂപ",
    "ശനിയാഴ്ച, 12 ഡിസംബർ",
    "രാവിലെ 11 മണിക്ക്",
    "വൈകുന്നേരം 4:30 മണിക്ക്",
    "പ്ലസ് ഒമ്പത് ഒന്ന്, ഒമ്പത് എട്ട് ഏഴ് ആറ് അഞ്ച്, നാല് മൂന്ന് രണ്ട് ഒന്ന് പൂജ്യം",
    "P അഞ്ച് രണ്ട് ഒന്ന് പൂജ്യം പൂജ്യം പൂജ്യം ഒന്ന് രണ്ട് മൂന്ന് നാല് അഞ്ച്",
  ],
  pa: [
    "1 ਕਰੋੜ 25 ਲੱਖ ਰੁਪਏ",
    "75 ਲੱਖ 50 ਹਜ਼ਾਰ 123 ਰੁਪਏ",
    "ਸ਼ਨੀਵਾਰ, 12 ਦਸੰਬਰ",
    "ਸਵੇਰੇ 11 ਵਜੇ",
    "ਸ਼ਾਮ 4:30 ਵਜੇ",
    "ਪਲੱਸ ਨੌਂ ਇੱਕ, ਨੌਂ ਅੱਠ ਸੱਤ ਛੇ ਪੰਜ, ਚਾਰ ਤਿੰਨ ਦੋ ਇੱਕ ਸਿਫ਼ਰ",
    "P ਪੰਜ ਦੋ ਇੱਕ ਸਿਫ਼ਰ ਸਿਫ਼ਰ ਸਿਫ਼ਰ ਇੱਕ ਦੋ ਤਿੰਨ ਚਾਰ ਪੰਜ",
  ],
  or: [
    "1 କୋଟି 25 ଲକ୍ଷ ଟଙ୍କା",
    "75 ଲକ୍ଷ 50 ହଜାର 123 ଟଙ୍କା",
    "ଶନିବାର, 12 ଡିସେମ୍ବର",
    "ସକାଳ 11ଟାରେ",
    "ସନ୍ଧ୍ୟା 4:30ଟାରେ",
    "ପ୍ଲସ ନଅ ଏକ, ନଅ ଆଠ ସାତ ଛଅ ପାଞ୍ଚ, ଚାରି ତିନି ଦୁଇ ଏକ ଶୂନ",
    "P ପାଞ୍ଚ ଦୁଇ ଏକ ଶୂନ ଶୂନ ଶୂନ ଏକ ଦୁଇ ତିନି ଚାରି ପାଞ୍ଚ",
  ],
};

describe("other languages (needs review)", () => {
  it("every supported language has a status", () => {
    expect(Object.keys(SPEAKABLE_STATUS).sort()).toEqual([...LOCALE_CODES].sort());
    expect(Object.keys(OTHERS).sort()).toEqual(
      LOCALE_CODES.filter((l) => SPEAKABLE_STATUS[l] === "needs-review").sort(),
    );
  });
  it.each(Object.entries(OTHERS))("%s", (locale, expected) => {
    expect([
      speakMoney(1250000000n, locale),
      speakMoney(755012300n, locale),
      speakDate("2026-12-12", locale, now),
      speakTime(11, 0, locale),
      speakTime(16, 30, locale),
      speakPhone("+919876543210", locale),
      speakCode("P52100012345", locale),
    ]).toEqual(expected);
  });
});

describe("addSpeakable", () => {
  it("adds a spoken version next to amounts, dates, moments, phones and RERA numbers", () => {
    const out = addSpeakable(
      {
        totalMinor: "1250000000",
        slots: [{ startsAt: "2026-12-12T05:30:00Z", date: "2026-12-12" }],
        reraNumber: "P52100012345",
        phone: "+919876543210",
        name: "Asha Heights",
      },
      "en",
      now,
    );
    expect(out).toMatchObject({
      totalMinor: "1250000000",
      totalSpoken: "one crore twenty-five lakh rupees",
      slots: [
        {
          startsAtSpoken: "Saturday the 12th of December at 11 in the morning",
          dateSpoken: "Saturday the 12th of December",
        },
      ],
      reraNumberSpoken: "P five two one zero zero zero one two three four five",
      phoneSpoken: "plus nine one, nine eight seven six five, four three two one zero",
      name: "Asha Heights",
    });
    expect(out).not.toHaveProperty("nameSpoken");
  });
});

/**
 * Fixed customer-facing texts the advisor sends without the model (introduction, safe
 * fallback, hand-over notice...). English, Hindi (Devanagari and Roman), Marathi and Tamil;
 * other languages use English until translated. Times and names come from settings, never
 * invented.
 */
export type TextKey =
  | "intro"
  | "fallback"
  | "handoverSoon"
  | "handoverNextDay"
  | "budgetMode"
  | "abuseWarning"
  | "closedAfterAbuse"
  | "sensitiveWarning"
  | "humanHasIt"
  | "offline";

type Catalogue = Record<TextKey, string>;

const en: Catalogue = {
  intro:
    "Hi! I'm {{name}}, the AI assistant at {{company}}. I can help you find a home, share project details and book a site visit. And if you'd rather talk to someone from our team, just say so anytime.",
  fallback:
    "Sorry, I don't have a confirmed answer on that right now. I've asked someone from our team to help you with it.",
  handoverSoon:
    "I've passed your conversation to our team. Someone will reply within {{minutes}} minutes.",
  handoverNextDay:
    "I've passed your conversation to our team. The office is closed right now, so someone will reply after {{opens}} on the next working day.",
  budgetMode:
    "Thank you for your message. Please share your name and what you are looking for; a member of our team will get back to you.",
  abuseWarning: "I want to help you. Please let us keep the conversation respectful.",
  closedAfterAbuse: "I am passing this conversation to our team. Thank you.",
  sensitiveWarning:
    "For your safety, please do not share Aadhaar, card numbers, passwords or codes from other services in chat.",
  humanHasIt:
    "Someone from our team is looking after this conversation and will reply to you soon.",
  offline:
    "Our team is away right now. Leave your name, number and message and we will get back to you.",
};

const hi: Catalogue = {
  intro:
    "नमस्ते! मैं {{name}} हूँ, {{company}} की एआई सहायक। मैं घर खोजने, जानकारी देने और साइट विज़िट बुक करने में मदद कर सकती हूँ। आप कभी भी हमारी टीम के किसी व्यक्ति से बात करने के लिए कह सकते हैं।",
  fallback:
    "माफ़ कीजिए, इस बारे में अभी मेरे पास पक्की जानकारी नहीं है। मैंने हमारी टीम के एक सदस्य से आपकी मदद करने को कहा है।",
  handoverSoon:
    "मैंने आपकी बातचीत हमारी टीम को दे दी है। टीम का एक सदस्य {{minutes}} मिनट के भीतर जवाब देगा।",
  handoverNextDay:
    "मैंने आपकी बातचीत हमारी टीम को दे दी है। अभी हमारा ऑफ़िस बंद है; अगले कार्य दिवस पर {{opens}} के बाद टीम का एक सदस्य जवाब देगा।",
  budgetMode:
    "आपके संदेश के लिए धन्यवाद। कृपया अपना नाम और आपकी ज़रूरत बताइए; हमारी टीम का एक सदस्य आपसे संपर्क करेगा।",
  abuseWarning: "मैं आपकी मदद करना चाहती हूँ। कृपया बातचीत सम्मानजनक रखें।",
  closedAfterAbuse: "मैं यह बातचीत हमारी टीम को दे रही हूँ। धन्यवाद।",
  sensitiveWarning:
    "आपकी सुरक्षा के लिए, कृपया चैट में आधार, कार्ड नंबर, पासवर्ड या दूसरी सेवाओं के कोड साझा न करें।",
  humanHasIt: "हमारी टीम का एक सदस्य इस बातचीत को देख रहा है और आपको जवाब देगा।",
  offline: "अभी हमारी टीम उपलब्ध नहीं है। अपना नाम, नंबर और संदेश छोड़ दीजिए, हम आपसे संपर्क करेंगे।",
};

const hiLatn: Catalogue = {
  intro:
    "Namaste! Main {{name}} hoon, {{company}} ki AI assistant. Main ghar dhoondhne, jaankari dene aur site visit book karne mein madad kar sakti hoon. Aap kabhi bhi hamari team ke kisi vyakti se baat kar sakte hain.",
  fallback:
    "Maaf kijiye, is baare mein abhi mere paas pakki jaankari nahi hai. Maine hamari team ke ek sadasya se aapki madad karne ko kaha hai.",
  handoverSoon:
    "Maine aapki baatcheet hamari team ko de di hai. Team ka ek sadasya {{minutes}} minute mein jawab dega.",
  handoverNextDay:
    "Maine aapki baatcheet hamari team ko de di hai. Abhi office band hai; agle working day {{opens}} ke baad team jawab degi.",
  budgetMode:
    "Aapke message ke liye dhanyavaad. Apna naam aur zaroorat bataiye; hamari team aapse sampark karegi.",
  abuseWarning: "Main aapki madad karna chahti hoon. Kripya baatcheet samman ke saath rakhein.",
  closedAfterAbuse: "Main yeh baatcheet hamari team ko de rahi hoon. Dhanyavaad.",
  sensitiveWarning:
    "Aapki suraksha ke liye chat mein Aadhaar, card number, password ya doosri services ke code share na karein.",
  humanHasIt: "Hamari team ka ek sadasya yeh baatcheet dekh raha hai aur aapko jawab dega.",
  offline:
    "Abhi hamari team uplabdh nahi hai. Apna naam, number aur message chhod dijiye, hum aapse sampark karenge.",
};

const mr: Catalogue = {
  intro:
    "नमस्कार! मी {{name}}, {{company}} ची एआय सहाय्यक आहे. घर शोधणे, माहिती देणे आणि साइट व्हिजिट बुक करणे यात मी मदत करू शकते. तुम्ही कधीही आमच्या टीममधील व्यक्तीशी बोलण्यास सांगू शकता.",
  fallback:
    "माफ करा, याबद्दल माझ्याकडे सध्या खात्रीशीर माहिती नाही. मी आमच्या टीममधील एका सदस्याला तुमची मदत करण्यास सांगितले आहे.",
  handoverSoon: "मी तुमचे संभाषण आमच्या टीमकडे दिले आहे. टीममधील एक सदस्य {{minutes}} मिनिटांत उत्तर देईल.",
  handoverNextDay:
    "मी तुमचे संभाषण आमच्या टीमकडे दिले आहे. आता ऑफिस बंद आहे; पुढील कामाच्या दिवशी {{opens}} नंतर टीम उत्तर देईल.",
  budgetMode:
    "तुमच्या संदेशाबद्दल धन्यवाद. कृपया तुमचे नाव आणि गरज सांगा; आमच्या टीममधील सदस्य तुमच्याशी संपर्क करेल.",
  abuseWarning: "मला तुमची मदत करायची आहे. कृपया संभाषण आदरपूर्वक ठेवा.",
  closedAfterAbuse: "मी हे संभाषण आमच्या टीमकडे देत आहे. धन्यवाद.",
  sensitiveWarning: "तुमच्या सुरक्षिततेसाठी चॅटमध्ये आधार, कार्ड नंबर, पासवर्ड किंवा इतर सेवांचे कोड शेअर करू नका.",
  humanHasIt: "आमच्या टीममधील एक सदस्य हे संभाषण पाहत आहे आणि तुम्हाला उत्तर देईल.",
  offline: "आमची टीम सध्या उपलब्ध नाही. तुमचे नाव, नंबर आणि संदेश ठेवा, आम्ही संपर्क करू.",
};

const ta: Catalogue = {
  intro:
    "வணக்கம்! நான் {{name}}, {{company}} நிறுவனத்தின் AI உதவியாளர். வீடு தேட, விவரங்கள் தர, சைட் விசிட் பதிவு செய்ய உதவுவேன். எப்போது வேண்டுமானாலும் எங்கள் குழுவில் ஒருவருடன் பேசக் கேட்கலாம்.",
  fallback:
    "மன்னிக்கவும், இதைப் பற்றி உறுதியான தகவல் என்னிடம் இப்போது இல்லை. எங்கள் குழுவில் ஒருவரிடம் உங்களுக்கு உதவக் கேட்டுள்ளேன்.",
  handoverSoon:
    "உங்கள் உரையாடலை எங்கள் குழுவிடம் ஒப்படைத்துள்ளேன். {{minutes}} நிமிடங்களில் ஒருவர் பதில் அளிப்பார்.",
  handoverNextDay:
    "உங்கள் உரையாடலை எங்கள் குழுவிடம் ஒப்படைத்துள்ளேன். அலுவலகம் இப்போது மூடப்பட்டுள்ளது; அடுத்த வேலை நாளில் {{opens}} க்குப் பிறகு பதில் வரும்.",
  budgetMode: "உங்கள் செய்திக்கு நன்றி. உங்கள் பெயரும் தேவையும் சொல்லுங்கள்; எங்கள் குழு உங்களைத் தொடர்பு கொள்ளும்.",
  abuseWarning: "நான் உங்களுக்கு உதவ விரும்புகிறேன். தயவுசெய்து உரையாடலை மரியாதையுடன் வைத்திருங்கள்.",
  closedAfterAbuse: "இந்த உரையாடலை எங்கள் குழுவிடம் ஒப்படைக்கிறேன். நன்றி.",
  sensitiveWarning:
    "உங்கள் பாதுகாப்பிற்காக ஆதார், கார்டு எண், கடவுச்சொல் அல்லது மற்ற சேவைகளின் குறியீடுகளை சாட்டில் பகிர வேண்டாம்.",
  humanHasIt: "எங்கள் குழுவில் ஒருவர் இந்த உரையாடலைப் பார்த்து உங்களுக்குப் பதில் அளிப்பார்.",
  offline: "எங்கள் குழு இப்போது இல்லை. உங்கள் பெயர், எண், செய்தியை விட்டுச் செல்லுங்கள்; நாங்கள் தொடர்பு கொள்வோம்.",
};

const CATALOGUES: Record<string, Catalogue> = { en, hi, "hi-latin": hiLatn, mr, ta };

export function customerText(
  key: TextKey,
  locale: string,
  script: "latin" | "native" | null | undefined,
  values: Record<string, string> = {},
): string {
  const catalogue =
    (script === "latin" && CATALOGUES[`${locale}-latin`]) || CATALOGUES[locale] || en;
  return catalogue[key].replace(/\{\{(\w+)\}\}/g, (_m, k: string) => values[k] ?? "");
}

export const TEXT_LANGUAGES = Object.keys(CATALOGUES);

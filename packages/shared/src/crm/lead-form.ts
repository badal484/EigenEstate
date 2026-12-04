import type { Locale } from "../locales.ts";

/** Labels of the website enquiry form snippet, in every supported language. */
export const LEAD_FORM_LABELS: Record<
  Locale,
  {
    name: string;
    phone: string;
    email: string;
    message: string;
    submit: string;
    thanks: string;
    error: string;
  }
> = {
  en: {
    name: "Your name",
    phone: "Mobile number",
    email: "Email (optional)",
    message: "What are you looking for? (optional)",
    submit: "Send enquiry",
    thanks: "Thank you. We will contact you soon.",
    error: "Sorry, something went wrong. Please try again.",
  },
  hi: {
    name: "आपका नाम",
    phone: "मोबाइल नंबर",
    email: "ईमेल (वैकल्पिक)",
    message: "आप क्या ढूँढ रहे हैं? (वैकल्पिक)",
    submit: "पूछताछ भेजें",
    thanks: "धन्यवाद। हम जल्द ही आपसे संपर्क करेंगे।",
    error: "क्षमा करें, कुछ गलत हो गया। कृपया फिर से प्रयास करें।",
  },
  mr: {
    name: "तुमचे नाव",
    phone: "मोबाइल नंबर",
    email: "ईमेल (ऐच्छिक)",
    message: "तुम्ही काय शोधत आहात? (ऐच्छिक)",
    submit: "चौकशी पाठवा",
    thanks: "धन्यवाद. आम्ही लवकरच तुमच्याशी संपर्क साधू.",
    error: "माफ करा, काहीतरी चुकले. कृपया पुन्हा प्रयत्न करा.",
  },
  gu: {
    name: "તમારું નામ",
    phone: "મોબાઇલ નંબર",
    email: "ઇમેઇલ (વૈકલ્પિક)",
    message: "તમે શું શોધી રહ્યા છો? (વૈકલ્પિક)",
    submit: "પૂછપરછ મોકલો",
    thanks: "આભાર. અમે ટૂંક સમયમાં તમારો સંપર્ક કરીશું.",
    error: "માફ કરશો, કંઈક ખોટું થયું. કૃપા કરીને ફરી પ્રયાસ કરો.",
  },
  ta: {
    name: "உங்கள் பெயர்",
    phone: "மொபைல் எண்",
    email: "மின்னஞ்சல் (விருப்பம்)",
    message: "நீங்கள் எதைத் தேடுகிறீர்கள்? (விருப்பம்)",
    submit: "விசாரணையை அனுப்பு",
    thanks: "நன்றி. விரைவில் உங்களைத் தொடர்புகொள்வோம்.",
    error: "மன்னிக்கவும், ஏதோ தவறு நடந்தது. மீண்டும் முயலவும்.",
  },
  te: {
    name: "మీ పేరు",
    phone: "మొబైల్ నంబర్",
    email: "ఇమెయిల్ (ఐచ్ఛికం)",
    message: "మీరు ఏమి వెతుకుతున్నారు? (ఐచ్ఛికం)",
    submit: "విచారణ పంపండి",
    thanks: "ధన్యవాదాలు. మేము త్వరలో మిమ్మల్ని సంప్రదిస్తాము.",
    error: "క్షమించండి, ఏదో తప్పు జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.",
  },
  kn: {
    name: "ನಿಮ್ಮ ಹೆಸರು",
    phone: "ಮೊಬೈಲ್ ಸಂಖ್ಯೆ",
    email: "ಇಮೇಲ್ (ಐಚ್ಛಿಕ)",
    message: "ನೀವು ಏನನ್ನು ಹುಡುಕುತ್ತಿದ್ದೀರಿ? (ಐಚ್ಛಿಕ)",
    submit: "ವಿಚಾರಣೆ ಕಳುಹಿಸಿ",
    thanks: "ಧನ್ಯವಾದಗಳು. ನಾವು ಶೀಘ್ರದಲ್ಲೇ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.",
    error: "ಕ್ಷಮಿಸಿ, ಏನೋ ತಪ್ಪಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
  },
  bn: {
    name: "আপনার নাম",
    phone: "মোবাইল নম্বর",
    email: "ইমেল (ঐচ্ছিক)",
    message: "আপনি কী খুঁজছেন? (ঐচ্ছিক)",
    submit: "জিজ্ঞাসা পাঠান",
    thanks: "ধন্যবাদ। আমরা শীঘ্রই আপনার সাথে যোগাযোগ করব।",
    error: "দুঃখিত, কিছু ভুল হয়েছে। আবার চেষ্টা করুন।",
  },
  ml: {
    name: "നിങ്ങളുടെ പേര്",
    phone: "മൊബൈൽ നമ്പർ",
    email: "ഇമെയിൽ (ഐച്ഛികം)",
    message: "നിങ്ങൾ എന്താണ് തിരയുന്നത്? (ഐച്ഛികം)",
    submit: "അന്വേഷണം അയയ്ക്കുക",
    thanks: "നന്ദി. ഞങ്ങൾ ഉടൻ നിങ്ങളെ ബന്ധപ്പെടും.",
    error: "ക്ഷമിക്കണം, എന്തോ പിശക് സംഭവിച്ചു. വീണ്ടും ശ്രമിക്കുക.",
  },
  pa: {
    name: "ਤੁਹਾਡਾ ਨਾਮ",
    phone: "ਮੋਬਾਈਲ ਨੰਬਰ",
    email: "ਈਮੇਲ (ਵਿਕਲਪਿਕ)",
    message: "ਤੁਸੀਂ ਕੀ ਲੱਭ ਰਹੇ ਹੋ? (ਵਿਕਲਪਿਕ)",
    submit: "ਪੁੱਛਗਿੱਛ ਭੇਜੋ",
    thanks: "ਧੰਨਵਾਦ। ਅਸੀਂ ਜਲਦੀ ਤੁਹਾਡੇ ਨਾਲ ਸੰਪਰਕ ਕਰਾਂਗੇ।",
    error: "ਮਾਫ਼ ਕਰਨਾ, ਕੁਝ ਗਲਤ ਹੋ ਗਿਆ। ਕਿਰਪਾ ਕਰਕੇ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
  },
  or: {
    name: "ଆପଣଙ୍କ ନାମ",
    phone: "ମୋବାଇଲ୍ ନମ୍ବର",
    email: "ଇମେଲ୍ (ଇଚ୍ଛାଧୀନ)",
    message: "ଆପଣ କ'ଣ ଖୋଜୁଛନ୍ତି? (ଇଚ୍ଛାଧୀନ)",
    submit: "ପଚାରି ପଠାନ୍ତୁ",
    thanks: "ଧନ୍ୟବାଦ। ଆମେ ଶୀଘ୍ର ଆପଣଙ୍କ ସହ ଯୋଗାଯୋଗ କରିବୁ।",
    error: "କ୍ଷମା କରନ୍ତୁ, କିଛି ଭୁଲ ହେଲା। ଦୟାକରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।",
  },
};

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/**
 * A self-contained HTML form a company pastes into its website. It posts JSON to the public
 * lead endpoint; the consent text shown is sent back as evidence (by version).
 * `website` is a hidden honeypot field that people never fill in.
 */
export function buildLeadFormSnippet(input: {
  apiUrl: string;
  siteKey: string;
  locale: Locale;
  consentText: string;
}): string {
  const l = LEAD_FORM_LABELS[input.locale] ?? LEAD_FORM_LABELS.en;
  const id = `eigen-lead-${input.siteKey.slice(0, 8).replace(/\W/g, "")}`;
  const endpoint = `${input.apiUrl}/api/v1/public/leads`;
  return `<!-- Eigen Estate enquiry form (${input.locale}) -->
<form id="${id}" lang="${input.locale}" style="display:grid;gap:8px;max-width:420px">
  <label>${escapeHtml(l.name)}<br><input name="name" required maxlength="200" autocomplete="name"></label>
  <label>${escapeHtml(l.phone)}<br><input name="phone" type="tel" required maxlength="30" autocomplete="tel"></label>
  <label>${escapeHtml(l.email)}<br><input name="email" type="email" maxlength="254" autocomplete="email"></label>
  <label>${escapeHtml(l.message)}<br><textarea name="message" maxlength="2000" rows="3"></textarea></label>
  <input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">
  <label><input name="consent" type="checkbox" required> ${escapeHtml(input.consentText)}</label>
  <button type="submit">${escapeHtml(l.submit)}</button>
  <p role="status" aria-live="polite"></p>
</form>
<script>
(function () {
  var f = document.getElementById(${JSON.stringify(id)});
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var d = new FormData(f), s = f.querySelector("[role=status]"), b = f.querySelector("button");
    b.disabled = true;
    fetch(${JSON.stringify(endpoint)}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        siteKey: ${JSON.stringify(input.siteKey)}, locale: ${JSON.stringify(input.locale)},
        name: d.get("name"), phone: d.get("phone"), email: d.get("email") || "",
        message: d.get("message") || "", website: d.get("website") || "",
        consent: d.get("consent") === "on"
      })
    }).then(function (r) {
      if (!r.ok) throw new Error(String(r.status));
      s.textContent = ${JSON.stringify(l.thanks)}; f.reset();
    }).catch(function () {
      s.textContent = ${JSON.stringify(l.error)};
    }).finally(function () { b.disabled = false; });
  });
})();
</script>`;
}

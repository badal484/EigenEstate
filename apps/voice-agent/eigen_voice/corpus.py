"""Synthetic 150+ utterance test audio corpus across 7 Indian languages & real-call conditions.

All utterances use fictional names, fictional projects, and clearly synthetic phone numbers.
If consented real recordings are placed in `fixtures/voice-corpus/consented-real/`, they are
automatically discovered and included alongside the synthetic corpus.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

CORPUS_LANGUAGES = ("hi", "hinglish", "en", "mr", "ta", "te", "bn")

CORPUS_CATEGORIES = (
    "budget_lakh_crore",
    "phone_number",
    "dates",
    "projects_localities",
    "mid_sentence_switch",
    "long_pause_mid_sentence",
    "short_answer",
    "backchannel",
    "real_interruption",
    "cough",
    "tv_traffic_noise",
    "two_people_speakerphone",
    "elderly_slow",
    "fast_speaker",
)


@dataclass(frozen=True)
class CorpusUtterance:
    id: str
    language: str
    category: str
    text: str
    speaker_style: str = "normal"
    pace: float = 1.0
    snr_db: float | None = None
    packet_loss_pct: float = 0.0
    jitter_ms: int = 0
    audio_path: str | None = None
    consented_real: bool = False


_SAMPLES_BY_LANG: dict[str, dict[str, str]] = {
    "hi": {
        "budget_lakh_crore": "मेरा बजट पचहत्तर लाख से एक करोड़ बीस लाख के बीच है।",
        "phone_number": "मेरा नंबर नौ आठ शून्य शून्य शून्य एक दो तीन चार पांच है।",
        "dates": "बारह जनवरी को सुबह ग्यारह बजे आ सकता हूँ।",
        "projects_localities": "बानेर में रिवरसाइड ग्रीन्स देखना है।",
        "mid_sentence_switch": "मुझे टू बीएचके चाहिए, around eighty lakh budget mein.",
        "long_pause_mid_sentence": "हमें... तीन बीएचके... रेडी टू मूव चाहिए।",
        "short_answer": "हाँ।",
        "backchannel": "हूँ, अच्छा।",
        "real_interruption": "रुकिए, पहले मुझे प्राइस बताइए।",
        "cough": "ख़ाँसी, माफ़ कीजिए, हाँ बानेर में।",
        "tv_traffic_noise": "ट्रैफिक बहुत है, आप कल सुबह कॉल कर सकते हैं।",
        "two_people_speakerphone": "अरे सुनो, दो बीएचके का बजट नब्बे लाख है।",
        "elderly_slow": "बेटा... धीरे से बताओ... कितना पड़ेगा कुल?",
        "fast_speaker": "जल्दी बताइए रिवरसाइड ग्रीन्स का पज़ेशन कब है और कॉस्ट शीट भेज दो।",
    },
    "hinglish": {
        "budget_lakh_crore": "Budget around 85 lakh to 1 crore 10 lakh tak hai.",
        "phone_number": "Mera number 98000 12345 hai, WhatsApp kar dena.",
        "dates": "15 February ko Saturday morning 11 baje visit fix kar lo.",
        "projects_localities": "Baner aur Wakad side mein Skyview Towers dekhna hai.",
        "mid_sentence_switch": "I want a 2 BHK, पर ready to move होना चाहिए.",
        "long_pause_mid_sentence": "Dekho... 3 BHK chahiye... but Baner mein.",
        "short_answer": "Theek hai.",
        "backchannel": "Haan ji.",
        "real_interruption": "Wait wait, RERA number WhatsApp kar do pehle.",
        "cough": "Sorry cough ho gaya, continue kijiye.",
        "tv_traffic_noise": "Background mein TV chal raha hai, thoda loud bolna.",
        "two_people_speakerphone": "Speaker pe hain, meri wife bhi sun rahi hain, 2 BHK dikhao.",
        "elderly_slow": "Haan beta... Baner mein... lift hai na building mein?",
        "fast_speaker": (
            "Bro urgent chahiye 2 BHK Baner ready possession exact all-inclusive price batao."
        ),
    },
    "en": {
        "budget_lakh_crore": "My budget is between seventy-five lakh and one crore twenty lakh.",
        "phone_number": "My number is nine eight zero zero zero, five four three two one.",
        "dates": "Can we schedule the site visit for the twelfth of January at eleven AM?",
        "projects_localities": "I'm interested in Riverside Greens in Baner and Oakridge in Wakad.",
        "mid_sentence_switch": "I'm looking in Kharadi, वैसे कोई ready option है?",
        "long_pause_mid_sentence": "We need... a three BHK... preferably on a higher floor.",
        "short_answer": "No.",
        "backchannel": "Hmm, okay.",
        "real_interruption": "Hold on, I don't want Pune, I'm asking about another city.",
        "cough": "Excuse me, could you repeat the starting price?",
        "tv_traffic_noise": "I'm driving right now, just text me the brochure.",
        "two_people_speakerphone": "We're on speaker, what's the carpet area for the 2 BHK?",
        "elderly_slow": "Please... speak slowly... what is the total cost with GST?",
        "fast_speaker": "Give me the 2 BHK carpet area possession date and booking amount quickly.",
    },
    "mr": {
        "budget_lakh_crore": "माझं बजेट पंच्याहत्तर लाख ते एक कोटी वीस लाखापर्यंत आहे.",
        "phone_number": "माझा नंबर नऊ आठ शून्य शून्य शून्य एक एक दोन दोन तीन आहे.",
        "dates": "बारा जानेवारीला सकाळी अकरा वाजता येऊ शकतो.",
        "projects_localities": "बाणेरमधला रिव्हरसाईड ग्रीन्स प्रकल्प पाहायचा आहे.",
        "mid_sentence_switch": "मला बाणेरमध्ये 2 BHK हवा आहे, ready to move.",
        "long_pause_mid_sentence": "आम्हाला... दोन बीएचके... पुण्यात हवा आहे.",
        "short_answer": "हो.",
        "backchannel": "बरं, ठीक आहे.",
        "real_interruption": "थांबा, आधी पूर्ण किंमत सांगा.",
        "cough": "माफ करा, पुन्हा सांगा ना.",
        "tv_traffic_noise": "बाहेर खूप आवाज आहे, व्हॉट्सॲपवर पाठवा.",
        "two_people_speakerphone": "स्पीकरवर आहोत, आम्हाला दोघांना फ्लॅट पाहायचा आहे.",
        "elderly_slow": "बाळा... हळू सांग... किती रुपये लागतील?",
        "fast_speaker": "बाणेरमध्ये टू बीएचकेचा ताबा कधी आहे आणि फायनल प्राईस सांगा.",
    },
    "ta": {
        "budget_lakh_crore": "என் பட்ஜெட் எண்பது லட்சம் முதல் ஒரு கோடி பத்து லட்சம் வரை.",
        "phone_number": "என் எண் ஒன்பது எட்டு பூஜ்ஜியம் பூஜ்ஜியம் பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து.",
        "dates": "ஜனவரி பன்னிரண்டாம் தேதி காலை பதினொரு மணிக்கு வரலாம்.",
        "projects_localities": "பானேரில் உள்ள ரிவர்சைட் கிரீன்ஸ் பார்க்க வேண்டும்.",
        "mid_sentence_switch": "எனக்கு 2 BHK வேண்டும், ready to move flat.",
        "long_pause_mid_sentence": "எங்களுக்கு... மூன்று பெட்ரூம்... வீடு வேண்டும்.",
        "short_answer": "சரி.",
        "backchannel": "ஹ்ம்ம், சரிங்க.",
        "real_interruption": "நிறுத்துங்கள், முதலில் விலையைச் சொல்லுங்கள்.",
        "cough": "மன்னிக்கவும், மீண்டும் சொல்லுங்கள்.",
        "tv_traffic_noise": "சாலையில் சத்தம் அதிகம், வாட்ஸ்அப்பில் அனுப்புங்கள்.",
        "two_people_speakerphone": "ஸ்பீக்கரில் இருக்கிறோம், கார்பெட் ஏரியா எவ்வளவு?",
        "elderly_slow": "மெதுவாகச் சொல்லுங்கள்... மொத்த விலை எவ்வளவு?",
        "fast_speaker": "பானேர் 2 BHK விலை மற்றும் பொசஷன் தேதி உடனே சொல்லுங்கள்.",
    },
    "te": {
        "budget_lakh_crore": "నా బడ్జెట్ ఎనభై లక్షల నుండి ఒక కోటి పది లక్షల వరకు ఉంది.",
        "phone_number": "నా నంబర్ తొమ్మిది ఎనిమిది సున్నా సున్నా సున్నా ఒకటి రెండు మూడు నాలుగు ఐదు.",
        "dates": "జనవరి పన్నెండవ తేదీ ఉదయం పదకొండు గంటలకు రాగలను.",
        "projects_localities": "బానేర్‌లోని రివర్‌సైడ్ గ్రీన్స్ చూడాలనుకుంటున్నాను.",
        "mid_sentence_switch": "నాకు 2 BHK కావాలి, ready to move ఉంటే చెప్పండి.",
        "long_pause_mid_sentence": "మాకు... మూడు బీహెచ్‌కే... ఫ్లాట్ కావాలి.",
        "short_answer": "అవును.",
        "backchannel": "అలాగే, చెప్పండి.",
        "real_interruption": "ఆగండి, ముందు ధర ఎంత ఉందో చెప్పండి.",
        "cough": "క్షమించండి, మళ్ళీ చెప్పండి.",
        "tv_traffic_noise": "ట్రాఫిక్‌లో ఉన్నాను, వాట్సాప్‌లో పంపండి.",
        "two_people_speakerphone": "స్పీకర్‌లో ఉన్నాము, కార్పెట్ ఏరియా ఎంత?",
        "elderly_slow": "నెమ్మదిగా చెప్పండి బాబు... మొత్తం ఖర్చు ఎంత అవుతుంది?",
        "fast_speaker": "బానేర్ 2 BHK రేటు మరియు పొజిషన్ డేట్ త్వరగా చెప్పండి.",
    },
    "bn": {
        "budget_lakh_crore": "আমার বাজেট পঁচাত্তর লাখ থেকে এক কোটি বিশ লাখের মধ্যে।",
        "phone_number": "আমার নম্বর নয় আট শূন্য শূন্য শূন্য এক দুই তিন চার পাঁচ।",
        "dates": "বারোই জানুয়ারি সকাল এগারোটায় সাইট ভিজিটে আসতে পারি।",
        "projects_localities": "বানেরের রিভারসাইড গ্রিনস প্রজেক্টটা দেখতে চাই।",
        "mid_sentence_switch": "আমার একটা 2 BHK চাই, ready to move হলে ভালো হয়।",
        "long_pause_mid_sentence": "আমাদের... তিন বিএইচকে... ফ্ল্যাট দরকার।",
        "short_answer": "হ্যাঁ।",
        "backchannel": "হুঁ, আচ্ছা।",
        "real_interruption": "দাঁড়ান, আগে দামটা বলুন।",
        "cough": "মাফ করবেন, আরেকবার বলুন।",
        "tv_traffic_noise": "বাইরে খুব আওয়াজ, হোয়াটসঅ্যাপে পাঠিয়ে দিন।",
        "two_people_speakerphone": "স্পিকারে আছি, কার্পেট এরিয়া কত?",
        "elderly_slow": "আস্তে বলুন... মোট খরচ কত পড়বে?",
        "fast_speaker": "বানের 2 BHK এর দাম আর পজেশন ডেট তাড়াতাড়ি বলুন।",
    },
}

_EXTRAS: list[tuple[str, str, str, str, float, float | None, float, int]] = [
    ("hi", "budget_lakh_crore", "नब्बे लाख के अंदर कोई अच्छा फ्लैट मिलेगा?", "fast", 1.25, 20.0, 0.0, 0),
    ("hi", "short_answer", "नहीं।", "normal", 1.0, None, 0.0, 0),
    ("hi", "short_answer", "ठीक है।", "normal", 1.0, None, 0.0, 0),
    ("hi", "backchannel", "हाँ जी।", "normal", 1.0, None, 0.0, 0),
    ("hinglish", "short_answer", "Haan.", "normal", 1.0, None, 0.0, 0),
    ("hinglish", "short_answer", "Nahi.", "normal", 1.0, None, 0.0, 0),
    ("hinglish", "backchannel", "Achha.", "normal", 1.0, None, 0.0, 0),
    ("hinglish", "backchannel", "Hmm.", "normal", 1.0, None, 0.0, 0),
    ("en", "short_answer", "Yes.", "normal", 1.0, None, 0.0, 0),
    ("en", "short_answer", "Okay.", "normal", 1.0, None, 0.0, 0),
    (
        "en",
        "budget_lakh_crore",
        "Under ninety lakh, two bedroom in Wakad.",
        "fast",
        1.25,
        10.0,
        2.0,
        20,
    ),
    (
        "en",
        "tv_traffic_noise",
        "Sorry, there's a lot of traffic, can you hear me?",
        "noisy",
        1.0,
        5.0,
        5.0,
        40,
    ),
    ("hi", "tv_traffic_noise", "बाहर बहुत शोर है, आवाज़ आ रही है क्या?", "noisy", 1.0, 5.0, 5.0, 40),
    (
        "hinglish",
        "tv_traffic_noise",
        "Metro mein hoon, awaaz cut ho rahi hai.",
        "noisy",
        1.0,
        5.0,
        5.0,
        60,
    ),
    ("mr", "budget_lakh_crore", "साठ लाखांच्या आत टू बीएचके आहे का?", "normal", 1.0, 20.0, 0.0, 0),
    ("ta", "short_answer", "இல்லை.", "normal", 1.0, None, 0.0, 0),
    ("te", "short_answer", "కాదు.", "normal", 1.0, None, 0.0, 0),
    ("bn", "short_answer", "না।", "normal", 1.0, None, 0.0, 0),
    # Additional noisy & degraded variants to exceed 150 utterances
    ("hi", "dates", "अगले शनिवार शाम चार बजे पक्का कर दीजिए।", "normal", 1.0, 20.0, 0.0, 0),
    ("hinglish", "dates", "Next Sunday 10:30 AM slot available hai?", "normal", 1.0, 10.0, 2.0, 20),
    ("en", "dates", "How about this Sunday at four in the evening?", "normal", 1.0, 20.0, 0.0, 0),
    (
        "hi",
        "projects_localities",
        "खराडी या वाकड में कोई नया प्रोजेक्ट है?",
        "normal",
        1.0,
        10.0,
        2.0,
        20,
    ),
    (
        "hinglish",
        "projects_localities",
        "Hinjewadi Phase 2 ke paas kuch hai kya?",
        "normal",
        1.0,
        10.0,
        0.0,
        0,
    ),
    (
        "en",
        "projects_localities",
        "Do you have anything ready to move in Kharadi?",
        "normal",
        1.0,
        10.0,
        2.0,
        20,
    ),
    ("hi", "real_interruption", "एक सेकंड, लोन कितना मिल जाएगा?", "fast", 1.2, None, 0.0, 0),
    (
        "hinglish",
        "real_interruption",
        "Ek minute, possession kab hai exact?",
        "fast",
        1.2,
        None,
        0.0,
        0,
    ),
    (
        "en",
        "real_interruption",
        "Sorry to cut in, what's the carpet area?",
        "fast",
        1.2,
        None,
        0.0,
        0,
    ),
    ("hi", "elderly_slow", "बेटा... लिफ्ट और पार्किंग की सुविधा है ना?", "elderly", 0.78, 20.0, 0.0, 0),
    (
        "en",
        "elderly_slow",
        "Could you... please speak a little slower?",
        "elderly",
        0.78,
        20.0,
        0.0,
        0,
    ),
    (
        "hinglish",
        "elderly_slow",
        "Haan ji... thoda clear boliye... samajh nahi aaya.",
        "elderly",
        0.78,
        10.0,
        2.0,
        20,
    ),
    (
        "hi",
        "phone_number",
        "लिखिए, नौ नौ नौ नौ नौ, एक दो तीन चार पांच।",
        "normal",
        1.0,
        10.0,
        2.0,
        20,
    ),
    (
        "en",
        "phone_number",
        "It's nine nine nine nine nine, zero zero zero zero one.",
        "normal",
        1.0,
        10.0,
        2.0,
        20,
    ),
    ("mr", "backchannel", "हं, पुढे सांगा.", "normal", 1.0, None, 0.0, 0),
    ("ta", "backchannel", "ஆமாம், சொல்லுங்க.", "normal", 1.0, None, 0.0, 0),
    ("te", "backchannel", "అవును, చెప్పండి.", "normal", 1.0, None, 0.0, 0),
    ("bn", "backchannel", "হ্যাঁ, বলুন।", "normal", 1.0, None, 0.0, 0),
    (
        "hi",
        "mid_sentence_switch",
        "हमें चाहिए three BHK near IT park, बजट एक करोड़।",
        "normal",
        1.0,
        10.0,
        0.0,
        0,
    ),
    (
        "en",
        "mid_sentence_switch",
        "What's the price, लगभग सत्तर लाख के आसपास?",
        "normal",
        1.0,
        10.0,
        0.0,
        0,
    ),
    (
        "hi",
        "long_pause_mid_sentence",
        "देखिए... हमें अगले महीने... शिफ्ट होना है।",
        "elderly",
        0.85,
        20.0,
        0.0,
        0,
    ),
    (
        "en",
        "long_pause_mid_sentence",
        "I'm thinking of... maybe next quarter... around March.",
        "normal",
        0.9,
        20.0,
        0.0,
        0,
    ),
    (
        "hi",
        "two_people_speakerphone",
        "अरे मम्मी पूछ रही हैं कि स्कूल पास में है क्या?",
        "noisy",
        1.0,
        10.0,
        2.0,
        20,
    ),
    (
        "en",
        "two_people_speakerphone",
        "My wife is asking if there's covered parking.",
        "noisy",
        1.0,
        10.0,
        2.0,
        20,
    ),
    ("hi", "cough", "हम्म, हाँ बताइए अब।", "noisy", 1.0, 10.0, 0.0, 0),
    ("en", "cough", "Sorry, bad throat today — go ahead.", "noisy", 1.0, 10.0, 0.0, 0),
    (
        "hi",
        "fast_speaker",
        "जीएसटी और स्टैम्प ड्यूटी मिलाकर टोटल कितना बनेगा जल्दी बताओ।",
        "fast",
        1.3,
        10.0,
        2.0,
        30,
    ),
    (
        "en",
        "fast_speaker",
        "Tell me stamp duty registration and GST all together right now.",
        "fast",
        1.3,
        10.0,
        2.0,
        30,
    ),
    (
        "mr",
        "fast_speaker",
        "रजिस्ट्रेशन आणि जीएसटी मिळून एकूण किती खर्च येईल?",
        "fast",
        1.25,
        10.0,
        0.0,
        0,
    ),
    (
        "ta",
        "fast_speaker",
        "பதிவு மற்றும் ஜிஎஸ்டி சேர்த்து மொத்தம் எவ்வளவு ஆகும்?",
        "fast",
        1.25,
        10.0,
        0.0,
        0,
    ),
    ("te", "fast_speaker", "రిజిస్ట్రేషన్ మరియు జీఎస్టీ కలిపి మొత్తం ఎంత అవుతుంది?", "fast", 1.25, 10.0, 0.0, 0),
    (
        "bn",
        "fast_speaker",
        "রেজিস্ট্রেশন আর জিএসটি মিলিয়ে মোট কত টাকা লাগবে?",
        "fast",
        1.25,
        10.0,
        0.0,
        0,
    ),
    (
        "hinglish",
        "budget_lakh_crore",
        "1.2 crore max ja sakta hoon agar 3 BHK bada ho.",
        "normal",
        1.0,
        10.0,
        0.0,
        0,
    ),
    (
        "en",
        "budget_lakh_crore",
        "Somewhere around sixty-five to seventy lakh.",
        "normal",
        1.0,
        20.0,
        0.0,
        0,
    ),
    ("hi", "budget_lakh_crore", "करीब साठ लाख तक का बजट है हमारा।", "normal", 1.0, 20.0, 0.0, 0),
    ("mr", "dates", "रविवारी दुपारी तीन वाजता चालेल का?", "normal", 1.0, 20.0, 0.0, 0),
    ("bn", "dates", "আগামী রবিবার বিকেল চারটেয় সময় হবে?", "normal", 1.0, 20.0, 0.0, 0),
    ("ta", "dates", "அடுத்த ஞாயிறு மாலை நான்கு மணிக்கு வரலாமா?", "normal", 1.0, 20.0, 0.0, 0),
    ("te", "dates", "వచ్చే ఆదివారం సాయంత్రం నాలుగు గంటలకు రావచ్చా?", "normal", 1.0, 20.0, 0.0, 0),
]


def build_synthetic_corpus() -> list[CorpusUtterance]:
    """Generate the >=150 utterance synthetic corpus across all 7 languages and 14 categories."""
    items: list[CorpusUtterance] = []
    idx = 0
    for lang in CORPUS_LANGUAGES:
        for cat in CORPUS_CATEGORIES:
            idx += 1
            text = _SAMPLES_BY_LANG[lang][cat]
            pace = 0.78 if cat == "elderly_slow" else (1.25 if cat == "fast_speaker" else 1.0)
            snr = 10.0 if cat in ("tv_traffic_noise", "two_people_speakerphone") else None
            items.append(
                CorpusUtterance(
                    id=f"{lang}_{cat}_{idx:03d}",
                    language=lang,
                    category=cat,
                    text=text,
                    speaker_style=cat,
                    pace=pace,
                    snr_db=snr,
                )
            )
    for lang, cat, text, style, pace, snr, loss, jitter in _EXTRAS:
        idx += 1
        items.append(
            CorpusUtterance(
                id=f"{lang}_{cat}_{idx:03d}",
                language=lang,
                category=cat,
                text=text,
                speaker_style=style,
                pace=pace,
                snr_db=snr,
                packet_loss_pct=loss,
                jitter_ms=jitter,
            )
        )
    return items


def load_corpus(root: Path | None = None) -> list[CorpusUtterance]:
    """Load synthetic corpus plus any consented real recordings in consented-real/."""
    items = build_synthetic_corpus()
    if root is None:
        root = Path(__file__).resolve().parents[3] / "fixtures" / "voice-corpus"
    real_dir = root / "consented-real"
    if real_dir.is_dir():
        for meta_file in sorted(real_dir.glob("*.json")):
            wav_file = meta_file.with_suffix(".wav")
            if not wav_file.is_file():
                continue
            data = json.loads(meta_file.read_text(encoding="utf-8"))
            if not data.get("written_consent"):
                continue
            items.append(
                CorpusUtterance(
                    id=str(data.get("id") or meta_file.stem),
                    language=str(data.get("language", "hi")),
                    category=str(data.get("category", "consented_real")),
                    text=str(data.get("text", "")),
                    audio_path=str(wav_file),
                    consented_real=True,
                )
            )
    return items

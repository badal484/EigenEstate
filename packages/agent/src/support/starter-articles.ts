/**
 * The 12 starter help articles (Prompt 10; the everyday screens are in screen-articles.ts), written from the product as built, in English and
 * Hindi. Installed by `pnpm help:install` (create-only: an article staff already edited is
 * left alone). Staff keep them current in the platform Help centre screen.
 */
export interface StarterArticle {
  slug: string;
  category:
    | "GETTING_STARTED"
    | "TEAM"
    | "MESSAGING"
    | "VOICE"
    | "CAMPAIGNS"
    | "DOCUMENTS"
    | "BROKERAGE"
    | "BILLING"
    | "PRIVACY"
    | "SECURITY";
  tags: string[];
  features: string[];
  screens: string[];
  en: { title: string; body: string };
  hi: { title: string; body: string };
}

export const STARTER_ARTICLES: StarterArticle[] = [
  {
    slug: "first-steps",
    category: "GETTING_STARTED",
    tags: ["setup", "checklist"],
    features: [],
    screens: ["home", "onboarding"],
    en: {
      title: "Your first steps in Eigen Estate",
      body: `The home page shows a checklist. Work through it in order:

1. Fill in your company profile (Company settings > Company profile): name, city, languages you speak with buyers.
2. Invite your team (Company settings > Team) and give each person a role.
3. Add your projects and units (Projects), so the AI advisor can answer from real data.
4. Connect WhatsApp, SMS or email (Company settings > Channels). Until then messages use the simulator only.
5. Turn on the AI advisor (Company settings > Advisor settings) and try it in the AI playground (AI advisor > AI playground).
6. Choose a plan (Company settings > Billing) before your trial ends.

Everything you do is recorded in the audit log (Company settings > Audit log).`,
    },
    hi: {
      title: "Eigen Estate में आपके पहले क़दम",
      body: `होम पेज पर एक चेकलिस्ट है। इसे क्रम से पूरा करें:

1. कंपनी प्रोफ़ाइल भरें (कंपनी सेटिंग > कंपनी प्रोफ़ाइल): नाम, शहर, खरीदारों से बात की भाषाएँ।
2. अपनी टीम को बुलाएँ (कंपनी सेटिंग > टीम) और हर व्यक्ति को भूमिका दें।
3. प्रोजेक्ट और यूनिट जोड़ें (प्रोजेक्ट), ताकि AI एडवाइज़र असली डेटा से जवाब दे।
4. WhatsApp, SMS या ईमेल जोड़ें (कंपनी सेटिंग > चैनल)। तब तक संदेश केवल सिम्युलेटर में जाते हैं।
5. AI एडवाइज़र चालू करें (कंपनी सेटिंग > एडवाइज़र सेटिंग) और AI प्लेग्राउंड में आज़माएँ (AI एडवाइज़र > AI प्लेग्राउंड)।
6. ट्रायल ख़त्म होने से पहले प्लान चुनें (कंपनी सेटिंग > बिलिंग)।

आपका हर काम ऑडिट लॉग में दर्ज होता है (कंपनी सेटिंग > ऑडिट लॉग)।`,
    },
  },
  {
    slug: "roles-and-record-visibility",
    category: "TEAM",
    tags: ["roles", "permissions", "team", "scope"],
    features: [],
    screens: ["team", "contacts", "deals"],
    en: {
      title: "Roles: who can see and do what",
      body: `Each person has one role in your company: Owner, Admin, Manager, Agent, Channel partner or Viewer.

- Owners and Admins see everything and manage the company.
- Managers see the whole company, or only their teams if you limit them.
- Agents see the contacts, enquiries and deals assigned to or shared with them.
- Channel partners see only their own firm's leads.
- Viewers can look but not change anything.

The database itself enforces this, so reports, exports and search also show only what a person may see. To change a role, go to Team, open the person and choose a new role.`,
    },
    hi: {
      title: "भूमिकाएँ: कौन क्या देख और कर सकता है",
      body: `आपकी कंपनी में हर व्यक्ति की एक भूमिका होती है: ओनर, एडमिन, मैनेजर, एजेंट, चैनल पार्टनर या व्यूअर।

- ओनर और एडमिन सब देखते हैं और कंपनी चलाते हैं।
- मैनेजर पूरी कंपनी देखते हैं, या सीमित करने पर केवल अपनी टीमें।
- एजेंट केवल अपने सौंपे या साझा किए गए संपर्क, पूछताछ और डील देखते हैं।
- चैनल पार्टनर केवल अपनी फ़र्म के लीड देखते हैं।
- व्यूअर देख सकते हैं, बदल नहीं सकते।

यह नियम डेटाबेस ख़ुद लागू करता है, इसलिए रिपोर्ट, एक्सपोर्ट और खोज भी वही दिखाते हैं जो व्यक्ति देख सकता है। भूमिका बदलने के लिए टीम में जाकर व्यक्ति चुनें।`,
    },
  },
  {
    slug: "connect-whatsapp",
    category: "MESSAGING",
    tags: ["whatsapp", "channels", "templates", "meta"],
    features: [],
    screens: ["settings", "messages", "inbox"],
    en: {
      title: "Connect WhatsApp and get templates approved",
      body: `Go to Company settings > Channels and choose WhatsApp. You need a Meta Business account, a phone number for WhatsApp Business and an access token from Meta.

After connecting:
- Messages that start a conversation must use a template approved by Meta. Create them under Templates and submit them; approval usually takes minutes to a day.
- Replies within 24 hours of the buyer's last message can be free text.
- If Meta rejects a template, you will see an alert with the reason. Edit and submit again.

Your keys are stored encrypted and shown only as the last 4 characters.`,
    },
    hi: {
      title: "WhatsApp जोड़ें और टेम्पलेट स्वीकृत कराएँ",
      body: `कंपनी सेटिंग > चैनल में जाकर WhatsApp चुनें। आपको Meta बिज़नेस खाता, WhatsApp Business के लिए फ़ोन नंबर और Meta का एक्सेस टोकन चाहिए।

जोड़ने के बाद:
- बातचीत शुरू करने वाले संदेश में Meta से स्वीकृत टेम्पलेट ज़रूरी है। टेम्पलेट में बनाकर भेजें; स्वीकृति में कुछ मिनट से एक दिन लगता है।
- खरीदार के आख़िरी संदेश के 24 घंटे के अंदर जवाब सामान्य टेक्स्ट हो सकता है।
- Meta टेम्पलेट अस्वीकार करे तो कारण के साथ अलर्ट दिखेगा। बदलकर फिर भेजें।

आपकी कुंजियाँ एन्क्रिप्ट होकर रखी जाती हैं और केवल आख़िरी 4 अक्षर दिखते हैं।`,
    },
  },
  {
    slug: "why-message-not-sent",
    category: "MESSAGING",
    tags: ["blocked", "consent", "quiet hours", "dnd", "failed"],
    features: [],
    screens: ["messages", "inbox", "contacts"],
    en: {
      title: "Why was my message not sent?",
      body: `Open Messages and click the message. The reason is shown in plain words. The most common ones:

- No consent: the buyer has not agreed to marketing messages, or withdrew consent. Service messages about their own booking are still allowed.
- Quiet hours: marketing messages and calls go out only between 09:00 and 21:00 India time (your company can narrow this).
- DND: marketing calls and SMS are blocked until a DND registry provider is connected.
- WhatsApp 24-hour window: outside it, only an approved template can be sent.
- Channel problem: the connection is down or Meta/Plivo refused the message.

The Help assistant (the ? button) can check a specific message for you.`,
    },
    hi: {
      title: "मेरा संदेश क्यों नहीं गया?",
      body: `संदेश खोलें और संदेश पर क्लिक करें। कारण आसान शब्दों में दिखता है। आम कारण:

- सहमति नहीं: खरीदार ने मार्केटिंग संदेशों के लिए हाँ नहीं कहा, या सहमति वापस ली। उनकी बुकिंग से जुड़े सर्विस संदेश फिर भी जा सकते हैं।
- शांत समय: मार्केटिंग संदेश और कॉल केवल भारत समय 09:00 से 21:00 के बीच जाते हैं (आपकी कंपनी इसे और छोटा कर सकती है)।
- DND: DND रजिस्ट्री प्रदाता जुड़ने तक मार्केटिंग कॉल और SMS रुके रहते हैं।
- WhatsApp 24 घंटे की सीमा: इसके बाहर केवल स्वीकृत टेम्पलेट जा सकता है।
- चैनल समस्या: कनेक्शन बंद है या Meta/Plivo ने संदेश अस्वीकार किया।

सहायता असिस्टेंट (? बटन) किसी ख़ास संदेश की जाँच कर सकता है।`,
    },
  },
  {
    slug: "ai-advisor",
    category: "MESSAGING",
    tags: ["ai", "advisor", "handover", "knowledge"],
    features: [],
    screens: ["advisor", "inbox"],
    en: {
      title: "How the AI advisor works",
      body: `The AI advisor answers buyers on WhatsApp, web chat and phone. It only uses your project data, prices and knowledge base; every reply is checked against those facts before it is sent.

- It hands the conversation to a person when the buyer asks, is upset, asks a legal or tax question, or when it is not sure. You see these in the Inbox.
- It never promises discounts, refunds or legal outcomes.
- Add answers to common questions under Advisor > Knowledge.
- Try changes safely in the AI playground (AI advisor > AI playground): nothing is sent from there.

Every answer is labelled as AI and every turn records the prompt version used.`,
    },
    hi: {
      title: "AI एडवाइज़र कैसे काम करता है",
      body: `AI एडवाइज़र WhatsApp, वेब चैट और फ़ोन पर खरीदारों को जवाब देता है। यह केवल आपके प्रोजेक्ट डेटा, कीमतों और नॉलेज बेस का उपयोग करता है; हर जवाब भेजने से पहले इन तथ्यों से जाँचा जाता है।

- खरीदार माँगे, नाराज़ हो, कानूनी या टैक्स सवाल पूछे, या AI को यक़ीन न हो, तो बातचीत व्यक्ति को सौंपी जाती है। ये इनबॉक्स में दिखती हैं।
- यह कभी छूट, रिफ़ंड या कानूनी नतीजे का वादा नहीं करता।
- आम सवालों के जवाब एडवाइज़र > नॉलेज में जोड़ें।
- बदलाव AI प्लेग्राउंड (AI एडवाइज़र > AI प्लेग्राउंड) में सुरक्षित आज़माएँ: वहाँ से कुछ नहीं भेजा जाता।

हर जवाब पर AI लेबल होता है और हर बार प्रॉम्प्ट वर्ज़न दर्ज होता है।`,
    },
  },
  {
    slug: "ai-calls-rules",
    category: "VOICE",
    tags: ["calls", "voice", "trai", "caller id", "calling window"],
    features: ["voice"],
    screens: ["voice", "calls"],
    en: {
      title: "AI calls and the calling rules in India",
      body: `AI calls use a phone number from your provider (Company settings > Voice settings > Phone numbers). Before any call we check:

- The buyer's consent for calls and the DND status.
- The calling window: 09:00 to 21:00 India time, narrowed by your settings, days and holidays.
- The number series rule for promotional and service calls, and your A2P declaration.
- Only one AI call at a time per contact. There are no dialling lists.

If a call fails, open Calls to see the reason. If you see "no caller ID", add or verify a number; we never fall back to another number. Answering machines count as not reached and no message is left.`,
    },
    hi: {
      title: "AI कॉल और भारत में कॉलिंग नियम",
      body: `AI कॉल आपके प्रदाता के फ़ोन नंबर से होती हैं (कंपनी सेटिंग > वॉइस सेटिंग > फ़ोन नंबर)। हर कॉल से पहले हम जाँचते हैं:

- कॉल के लिए खरीदार की सहमति और DND स्थिति।
- कॉलिंग समय: भारत समय 09:00 से 21:00, आपकी सेटिंग, दिनों और छुट्टियों के अनुसार कम।
- प्रमोशनल और सर्विस कॉल के नंबर सीरीज़ नियम, और आपकी A2P घोषणा।
- हर संपर्क को एक समय में केवल एक AI कॉल। कोई डायलिंग लिस्ट नहीं।

कॉल न लगे तो कॉल में कारण देखें। "कॉलर आईडी नहीं" दिखे तो नंबर जोड़ें या सत्यापित करें; हम कभी दूसरे नंबर पर नहीं जाते। आंसरिंग मशीन को "नहीं मिले" माना जाता है और कोई संदेश नहीं छोड़ा जाता।`,
    },
  },
  {
    slug: "campaign-approval",
    category: "CAMPAIGNS",
    tags: ["campaigns", "approval", "paused", "journeys"],
    features: ["campaigns"],
    screens: ["campaigns", "journeys"],
    en: {
      title: "Campaigns: approval, sending times and pauses",
      body: `A marketing or service campaign starts only after a second person with approval rights approves it; the person who built it cannot approve it.

Campaign messages have the lowest priority, so one-to-one messages always go first. Sending happens only inside the calling window and stops at once when someone presses "Stop all outbound".

A campaign pauses by itself when, for example, too many messages fail, a template is rejected or there is no valid caller ID. Open the campaign to see why, fix the cause and resume it. Journeys send step by step; editing a journey makes a new version and contacts stay on theirs.`,
    },
    hi: {
      title: "कैंपेन: स्वीकृति, भेजने का समय और रुकना",
      body: `मार्केटिंग या सर्विस कैंपेन तभी शुरू होता है जब स्वीकृति अधिकार वाला दूसरा व्यक्ति उसे स्वीकार करे; बनाने वाला स्वयं स्वीकार नहीं कर सकता।

कैंपेन संदेशों की प्राथमिकता सबसे कम है, इसलिए व्यक्तिगत संदेश हमेशा पहले जाते हैं। भेजना केवल कॉलिंग समय में होता है और "सारे आउटबाउंड रोकें" दबाते ही रुक जाता है।

कैंपेन अपने-आप रुकता है जब, जैसे, बहुत संदेश विफल हों, टेम्पलेट अस्वीकार हो या वैध कॉलर आईडी न हो। कारण देखने के लिए कैंपेन खोलें, ठीक करें और फिर चालू करें। जर्नी क़दम-दर-क़दम भेजती है; जर्नी बदलने से नया वर्ज़न बनता है और संपर्क अपने वर्ज़न पर रहते हैं।`,
    },
  },
  {
    slug: "documents-review",
    category: "DOCUMENTS",
    tags: ["documents", "scan", "review", "deadlines", "aadhaar"],
    features: ["documents"],
    screens: ["documents", "deadlines"],
    en: {
      title: "Uploading documents, review and deadlines",
      body: `Upload agreements, receipts and letters under Documents. Each file is first scanned for viruses, then stored encrypted. Aadhaar numbers are masked before anything is read.

Eigen Estate then suggests values (for example a payment due date), each with the exact quote from the page. Nothing changes in your records until a person confirms the value under Review. Confirmed due dates become deadlines, and buyers get reminders only from the "payment reminders" journey.

If a document is stuck, it usually waits for the virus scanner or needs a password. Open it to see its stage.`,
    },
    hi: {
      title: "दस्तावेज़ अपलोड, समीक्षा और समय-सीमाएँ",
      body: `एग्रीमेंट, रसीदें और पत्र दस्तावेज़ में अपलोड करें। हर फ़ाइल पहले वायरस के लिए स्कैन होती है, फिर एन्क्रिप्ट होकर रखी जाती है। कुछ भी पढ़ने से पहले आधार नंबर छिपा दिए जाते हैं।

फिर Eigen Estate मान सुझाता है (जैसे भुगतान की तारीख़), हर एक पेज के सटीक उद्धरण के साथ। जब तक कोई व्यक्ति समीक्षा में मान की पुष्टि न करे, आपके रिकॉर्ड में कुछ नहीं बदलता। पुष्टि की गई तारीख़ें समय-सीमा बनती हैं, और खरीदारों को याद केवल "भुगतान रिमाइंडर" जर्नी से जाती है।

दस्तावेज़ अटका हो तो अक्सर वह वायरस स्कैनर का इंतज़ार कर रहा होता है या उसे पासवर्ड चाहिए। स्थिति देखने के लिए उसे खोलें।`,
    },
  },
  {
    slug: "brokerage-tracking",
    category: "BROKERAGE",
    tags: ["brokerage", "commission", "developer", "invoice"],
    features: ["brokerage"],
    screens: ["deals", "documents", "reports"],
    en: {
      title: "Tracking brokerage from developers",
      body: `When a deal is booked, Eigen Estate creates a brokerage item using the terms in your agreement with the developer (confirmed from the document, with its quote).

Each item moves through: not yet due, invoiceable, invoiced, paid or part paid. Disputed items stay visible until you resolve them. The Brokerage report shows what you expect and what you have received, and every number opens the matching list.

Channel partners see only their own firm's brokerage.`,
    },
    hi: {
      title: "डेवलपर से ब्रोकरेज का हिसाब",
      body: `डील बुक होने पर Eigen Estate डेवलपर के साथ आपके एग्रीमेंट की शर्तों (दस्तावेज़ से पुष्टि की गई, उद्धरण के साथ) से ब्रोकरेज आइटम बनाता है।

हर आइटम इन चरणों से गुज़रता है: अभी देय नहीं, बिल योग्य, बिल भेजा, भुगतान या आंशिक भुगतान। विवादित आइटम हल होने तक दिखते रहते हैं। ब्रोकरेज रिपोर्ट दिखाती है कि आप क्या उम्मीद करते हैं और क्या मिला, और हर संख्या उसकी सूची खोलती है।

चैनल पार्टनर केवल अपनी फ़र्म का ब्रोकरेज देखते हैं।`,
    },
  },
  {
    slug: "plans-wallet-invoices",
    category: "BILLING",
    tags: ["plan", "wallet", "invoice", "gst", "payment"],
    features: [],
    screens: ["billing"],
    en: {
      title: "Plans, wallet and invoices",
      body: `Your plan includes seats and monthly allowances (AI turns, call minutes, document pages, campaign sends). Usage above the allowance is charged from your wallet at the plan's rates.

- Top up the wallet under Billing > Wallet. You pay on the payment provider's page; card details and UPI PINs never reach Eigen Estate. The wallet is credited only when the provider confirms the payment.
- Invoices carry GST and gap-free numbers; issued invoices never change (corrections are credit notes).
- If an invoice stays unpaid after the grace period, outgoing marketing stops. Service messages and your own replies keep working.`,
    },
    hi: {
      title: "प्लान, वॉलेट और बिल",
      body: `आपके प्लान में सीटें और मासिक सीमाएँ शामिल हैं (AI जवाब, कॉल मिनट, दस्तावेज़ पेज, कैंपेन संदेश)। सीमा से ऊपर का उपयोग प्लान की दरों पर वॉलेट से कटता है।

- वॉलेट बिलिंग > वॉलेट में रिचार्ज करें। भुगतान प्रदाता के पेज पर होता है; कार्ड विवरण और UPI पिन कभी Eigen Estate तक नहीं पहुँचते। प्रदाता के भुगतान की पुष्टि करने पर ही वॉलेट में पैसा आता है।
- बिलों में GST और बिना अंतर वाले नंबर होते हैं; जारी बिल कभी नहीं बदलते (सुधार क्रेडिट नोट से होते हैं)।
- छूट अवधि के बाद भी बिल बकाया रहे तो मार्केटिंग रुक जाती है। सर्विस संदेश और आपके अपने जवाब चलते रहते हैं।`,
    },
  },
  {
    slug: "support-access",
    category: "PRIVACY",
    tags: ["support", "access", "privacy", "audit"],
    features: [],
    screens: ["support", "settings"],
    en: {
      title: "When Eigen Estate support may see your data",
      body: `Eigen Estate staff cannot see your contacts, deals or documents unless your company allows it.

If support needs to look, they ask on your ticket for a few hours of read-only access. An Owner or Admin can allow or refuse it. While access is open, everyone in your company sees a banner, and every page support opens is written to your audit log with the ticket number. Access ends by itself, or earlier if you revoke it under Company settings > Security.`,
    },
    hi: {
      title: "Eigen Estate सपोर्ट आपका डेटा कब देख सकता है",
      body: `जब तक आपकी कंपनी अनुमति न दे, Eigen Estate स्टाफ़ आपके संपर्क, डील या दस्तावेज़ नहीं देख सकता।

सपोर्ट को देखना हो तो वे आपके टिकट पर कुछ घंटों की केवल-पढ़ने वाली पहुँच माँगते हैं। ओनर या एडमिन इसे दे या मना कर सकते हैं। पहुँच खुली रहने तक आपकी कंपनी में सबको एक बैनर दिखता है, और सपोर्ट जो भी पेज खोलता है वह टिकट नंबर के साथ आपके ऑडिट लॉग में दर्ज होता है। पहुँच अपने-आप ख़त्म होती है, या कंपनी सेटिंग > सुरक्षा में पहले हटा सकते हैं।`,
    },
  },
  {
    slug: "service-desk",
    category: "GETTING_STARTED",
    tags: ["service desk", "buyers", "snags", "complaints", "handover"],
    features: ["serviceDesk"],
    screens: ["service", "reports"],
    en: {
      title: "The service desk for buyers",
      body: `After booking, buyers can raise requests on WhatsApp, chat, phone or email: payment questions, documents, possession, snags, complaints, cancellation or refund requests and loan help. Each request gets a reference like ASH-SR-00123 and a promised reply time from your settings.

- Reply from the request page; the buyer gets the update in their language through the notification hub.
- Snags can be listed room by room with photos, and printed as a PDF report. You can block handover until all snags are closed.
- Serious complaints (for example mentioning a lawyer, RERA or court) are flagged to managers at once.
- For refund requests a person sees the booking, the quoted terms and the payments. Eigen Estate never calculates or promises an amount.`,
    },
    hi: {
      title: "खरीदारों के लिए सर्विस डेस्क",
      body: `बुकिंग के बाद खरीदार WhatsApp, चैट, फ़ोन या ईमेल पर अनुरोध कर सकते हैं: भुगतान सवाल, दस्तावेज़, कब्ज़ा, कमियाँ, शिकायतें, रद्दीकरण या रिफ़ंड अनुरोध और लोन सहायता। हर अनुरोध को ASH-SR-00123 जैसा संदर्भ और आपकी सेटिंग से जवाब का समय मिलता है।

- अनुरोध पेज से जवाब दें; खरीदार को नोटिफ़िकेशन हब से उनकी भाषा में अपडेट मिलता है।
- कमियाँ कमरे-दर-कमरे फ़ोटो के साथ दर्ज करें और PDF रिपोर्ट छापें। सभी कमियाँ बंद होने तक हैंडओवर रोक सकते हैं।
- गंभीर शिकायतें (जैसे वकील, RERA या कोर्ट का ज़िक्र) तुरंत मैनेजरों को दिखाई जाती हैं।
- रिफ़ंड अनुरोधों में व्यक्ति बुकिंग, उद्धृत शर्तें और भुगतान देखता है। Eigen Estate कभी राशि न निकालता है न वादा करता है।`,
    },
  },
];

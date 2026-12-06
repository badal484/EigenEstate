/**
 * Help articles for the everyday screens (home, contacts, deals, visits, tasks, projects,
 * listings, holds and bookings, import, channel partners, account, notifications), so the
 * "?" panel has an answer on every main screen. Written from the product as built, in English
 * and Hindi; installed with the starter articles by `pnpm help:install`.
 */
import type { StarterArticle } from "./starter-articles.ts";

export const SCREEN_ARTICLES: StarterArticle[] = [
  {
    slug: "home-dashboard",
    category: "GETTING_STARTED",
    tags: ["home", "dashboard", "numbers"],
    features: [],
    screens: ["home"],
    en: {
      title: "What the home page shows",
      body: `The home page is your day at a glance. You only see numbers for records you are allowed to see.

- Quick actions: add a contact, a deal or a site visit, or upload a document.
- Number cards: new enquiries today, site visits this week, your overdue tasks and tasks due today, open deals, available units, units on hold and bookings this month. Click a card to open the list behind it.
- Open deals by stage: each bar is that stage's share of all open deals. The biggest stage is highlighted.
- Needs your attention: things to act on now, such as documents waiting for review or deadlines in the next 7 days.
- Recent activity: the latest messages, calls, notes and visits on your contacts.
- Get started: the setup steps for a new company. An Owner or Admin can hide steps.`,
    },
    hi: {
      title: "होम पेज पर क्या दिखता है",
      body: `होम पेज आपके दिन की झलक है। आपको केवल उन्हीं रिकॉर्ड की गिनती दिखती है जिन्हें देखने की आपको अनुमति है।

- त्वरित काम: संपर्क, डील या साइट विज़िट जोड़ें, या दस्तावेज़ अपलोड करें।
- गिनती कार्ड: आज की नई पूछताछ, इस हफ़्ते की साइट विज़िट, आपके देर हुए और आज के काम, खुली डील, उपलब्ध यूनिट, होल्ड पर यूनिट और इस महीने की बुकिंग। कार्ड पर क्लिक करके उसके पीछे की सूची खोलें।
- चरण के अनुसार खुली डील: हर पट्टी उस चरण का सभी खुली डील में हिस्सा है। सबसे बड़ा चरण उभरा हुआ दिखता है।
- आपका ध्यान चाहिए: अभी करने वाले काम, जैसे समीक्षा के लिए दस्तावेज़ या अगले 7 दिनों की समय-सीमाएँ।
- हाल की गतिविधि: आपके संपर्कों पर ताज़ा संदेश, कॉल, नोट और विज़िट।
- शुरुआत करें: नई कंपनी के सेटअप क़दम। ओनर या एडमिन क़दम छिपा सकते हैं।`,
    },
  },
  {
    slug: "contacts-and-enquiries",
    category: "GETTING_STARTED",
    tags: ["contacts", "enquiries", "duplicates", "assign", "merge"],
    features: [],
    screens: ["contacts", "enquiries", "search"],
    en: {
      title: "Contacts and enquiries",
      body: `A contact is a person (a buyer, tenant or owner). An enquiry is what they are looking for: budget, location, size, and when they want to buy. One contact can have several enquiries.

- Add a contact with "+ Add a contact" on the Contacts page. A phone number is checked as you type: if the person already exists, you are told so instead of creating a duplicate. If they belong to a colleague you cannot see, ask your manager.
- Assign and share: a manager can give a contact to an agent, or share it so two people can work on it.
- Merge duplicates: on a contact, use "Merge a duplicate". Phones, emails, enquiries, deals, activities and permissions move to the contact you keep.
- Permission to contact: each contact shows which messages and calls they agreed to. Record new permission on the contact, with evidence. If a buyer says stop, record the opt-out and it applies straight away.
- New enquiries can be assigned automatically by rules (Company settings > CRM settings).`,
    },
    hi: {
      title: "संपर्क और पूछताछ",
      body: `संपर्क एक व्यक्ति है (खरीदार, किरायेदार या मालिक)। पूछताछ बताती है कि वे क्या ढूँढ रहे हैं: बजट, जगह, आकार और कब ख़रीदना है। एक संपर्क की कई पूछताछ हो सकती हैं।

- संपर्क पेज पर "+ Add a contact" से संपर्क जोड़ें। टाइप करते ही फ़ोन नंबर जाँचा जाता है: व्यक्ति पहले से हो तो डुप्लिकेट बनने के बजाय आपको बताया जाता है। अगर वह किसी ऐसे सहकर्मी का है जिसे आप नहीं देख सकते, तो अपने मैनेजर से पूछें।
- सौंपना और साझा करना: मैनेजर संपर्क किसी एजेंट को दे सकता है, या साझा कर सकता है ताकि दो लोग उस पर काम करें।
- डुप्लिकेट जोड़ना: संपर्क पर "Merge a duplicate" चुनें। फ़ोन, ईमेल, पूछताछ, डील, गतिविधियाँ और अनुमतियाँ रखे गए संपर्क में चली जाती हैं।
- संपर्क की अनुमति: हर संपर्क पर दिखता है कि उन्होंने किन संदेशों और कॉल की सहमति दी है। नई सहमति सबूत के साथ दर्ज करें। खरीदार मना करे तो ऑप्ट-आउट दर्ज करें, वह तुरंत लागू होता है।
- नई पूछताछ नियमों से अपने-आप सौंपी जा सकती है (कंपनी सेटिंग > CRM सेटिंग)।`,
    },
  },
  {
    slug: "import-and-export",
    category: "GETTING_STARTED",
    tags: ["import", "export", "csv", "spreadsheet"],
    features: [],
    screens: ["data", "contacts"],
    en: {
      title: "Import contacts, enquiries and units from a spreadsheet",
      body: `Open Contacts and choose "Import and export" (you need the import or export permission).

1. Save your sheet as a CSV file and upload it. Choose what it holds: contacts, enquiries, or the units of a project.
2. Check the preview: each column is matched to a field, and rows with problems are listed before anything is saved.
3. Choose what to do when a phone number already exists: skip the row, fill only empty fields, or report it as an error.
4. Confirm. The import runs in the background; its result shows on the same page.

Importing permission to send marketing needs evidence (for example a signed form or a web form record). Without it, contacts are imported but marketing stays off for them.

Exports download the lists you may see. Phone numbers are masked unless you have the full export permission, and every export is recorded in the audit log.`,
    },
    hi: {
      title: "स्प्रेडशीट से संपर्क, पूछताछ और यूनिट इम्पोर्ट करें",
      body: `संपर्क खोलें और "Import and export" चुनें (इसके लिए इम्पोर्ट या एक्सपोर्ट की अनुमति चाहिए)।

1. अपनी शीट CSV फ़ाइल के रूप में सेव करके अपलोड करें। चुनें कि उसमें क्या है: संपर्क, पूछताछ या किसी प्रोजेक्ट की यूनिट।
2. पूर्वावलोकन जाँचें: हर कॉलम एक फ़ील्ड से मिलाया जाता है, और गड़बड़ पंक्तियाँ सेव होने से पहले दिखाई जाती हैं।
3. फ़ोन नंबर पहले से हो तो क्या करें, चुनें: पंक्ति छोड़ें, केवल ख़ाली फ़ील्ड भरें, या त्रुटि बताएँ।
4. पुष्टि करें। इम्पोर्ट पीछे चलता है; नतीजा उसी पेज पर दिखता है।

मार्केटिंग भेजने की अनुमति इम्पोर्ट करने के लिए सबूत चाहिए (जैसे हस्ताक्षरित फ़ॉर्म या वेब फ़ॉर्म का रिकॉर्ड)। सबूत के बिना संपर्क इम्पोर्ट होते हैं पर उनके लिए मार्केटिंग बंद रहती है।

एक्सपोर्ट में वही सूचियाँ आती हैं जो आप देख सकते हैं। पूरी एक्सपोर्ट अनुमति के बिना फ़ोन नंबर छिपे रहते हैं, और हर एक्सपोर्ट ऑडिट लॉग में दर्ज होता है।`,
    },
  },
  {
    slug: "deals-pipeline",
    category: "GETTING_STARTED",
    tags: ["deals", "pipeline", "stages"],
    features: [],
    screens: ["deals"],
    en: {
      title: "Deals and the sales pipeline",
      body: `A deal is one possible sale: a buyer, usually a unit, and a price. The Deals page shows every open deal by stage: New, Contacted, Qualified, Site visit scheduled, Site visit done, Negotiation, Booked, Agreement signed, Registered, and finally Won or Lost.

- Move a deal to its next stage when something real happens. Every move is written to the deal's timeline.
- Mark a deal Lost with a reason, so reports show why sales are lost.
- Booking a unit from a deal moves it to Booked and freezes the price and payment plan (see "Holds and bookings").
- Your company can rename stages or add its own (Company settings > CRM settings).
- Agents see their own deals; managers see their team's; owners and admins see all.`,
    },
    hi: {
      title: "डील और बिक्री पाइपलाइन",
      body: `डील एक संभावित बिक्री है: एक खरीदार, आमतौर पर एक यूनिट और एक कीमत। डील पेज हर खुली डील को चरण के अनुसार दिखाता है: नई, संपर्क हुआ, योग्य, साइट विज़िट तय, साइट विज़िट हुई, मोलभाव, बुक, एग्रीमेंट साइन, रजिस्टर्ड, और अंत में जीती या हारी।

- कुछ असली होने पर डील को अगले चरण में ले जाएँ। हर बदलाव डील की टाइमलाइन में दर्ज होता है।
- डील को कारण के साथ हारी हुई चिह्नित करें, ताकि रिपोर्ट बताएँ कि बिक्री क्यों छूटती है।
- डील से यूनिट बुक करने पर वह बुक चरण में जाती है और कीमत व भुगतान योजना तय हो जाती है ("होल्ड और बुकिंग" देखें)।
- आपकी कंपनी चरणों के नाम बदल सकती है या अपने चरण जोड़ सकती है (कंपनी सेटिंग > CRM सेटिंग)।
- एजेंट अपनी डील देखते हैं; मैनेजर अपनी टीम की; ओनर और एडमिन सभी।`,
    },
  },
  {
    slug: "site-visits-and-tasks",
    category: "GETTING_STARTED",
    tags: ["site visits", "tasks", "reminders"],
    features: [],
    screens: ["visits", "tasks"],
    en: {
      title: "Site visits and tasks",
      body: `Site visits: the Site visits page shows the week day by day, in India time. Schedule a visit with a date, time, project and the person who will meet the buyer. That person gets a reminder before the visit. Afterwards, mark it Done (with feedback), Did not come, Rescheduled or Cancelled. Visits appear on the contact and deal timelines.

Tasks: My tasks lists your follow-ups with their due date and priority. Overdue tasks are marked in red and counted on the home page. A task can be linked to a contact or a deal; mark it done when finished. Managers can give tasks to their team.`,
    },
    hi: {
      title: "साइट विज़िट और काम",
      body: `साइट विज़िट: साइट विज़िट पेज हफ़्ते को दिन-ब-दिन, भारत समय में दिखाता है। तारीख़, समय, प्रोजेक्ट और खरीदार से मिलने वाले व्यक्ति के साथ विज़िट तय करें। उस व्यक्ति को विज़िट से पहले याद दिलाया जाता है। बाद में इसे हुई (फ़ीडबैक के साथ), नहीं आए, दोबारा तय या रद्द चिह्नित करें। विज़िट संपर्क और डील की टाइमलाइन में दिखती हैं।

काम: My tasks आपके फ़ॉलो-अप उनकी तारीख़ और प्राथमिकता के साथ दिखाता है। देर हुए काम लाल चिह्नित होते हैं और होम पेज पर गिने जाते हैं। काम किसी संपर्क या डील से जुड़ा हो सकता है; पूरा होने पर उसे पूरा चिह्नित करें। मैनेजर अपनी टीम को काम दे सकते हैं।`,
    },
  },
  {
    slug: "projects-units-prices",
    category: "GETTING_STARTED",
    tags: ["projects", "units", "prices", "payment plan", "cost sheet"],
    features: [],
    screens: ["projects", "units"],
    en: {
      title: "Projects, units and prices",
      body: `A project is a building or development you sell. Add it on the Projects page with its RERA number, then its towers and units.

- Units can be added one by one, or many at once with "Add many units from a CSV file".
- Each unit has a type, area, floor, facing, price and status (available, on hold, booked).
- Payment plans list milestones as percentages of the price; a plan can only be saved when the milestones add up to exactly 100%.
- The cost sheet of a unit shows the price with its charges and GST.

The AI advisor answers buyers only from this data, so keep prices and availability current.`,
    },
    hi: {
      title: "प्रोजेक्ट, यूनिट और कीमतें",
      body: `प्रोजेक्ट वह इमारत या विकास है जिसे आप बेचते हैं। प्रोजेक्ट पेज पर उसे RERA नंबर के साथ जोड़ें, फिर उसके टावर और यूनिट।

- यूनिट एक-एक करके जोड़ें, या "Add many units from a CSV file" से एक साथ कई।
- हर यूनिट का प्रकार, क्षेत्रफल, मंज़िल, दिशा, कीमत और स्थिति (उपलब्ध, होल्ड पर, बुक) होती है।
- भुगतान योजनाएँ कीमत के प्रतिशत में किस्तें बताती हैं; योजना तभी सेव होती है जब किस्तें मिलकर ठीक 100% हों।
- यूनिट की कॉस्ट शीट कीमत को शुल्क और GST के साथ दिखाती है।

AI एडवाइज़र खरीदारों को केवल इसी डेटा से जवाब देता है, इसलिए कीमतें और उपलब्धता ताज़ा रखें।`,
    },
  },
  {
    slug: "listings-resale-rent",
    category: "BROKERAGE",
    tags: ["listings", "resale", "rent", "mandate"],
    features: [],
    screens: ["listings"],
    en: {
      title: "Resale and rental listings",
      body: `Listings are properties you sell or rent for an owner, outside a developer's project.

- Add a listing as Resale (asking price) or Rent (monthly rent and deposit), with its location, size, furnishing and the date it is available.
- Link the owner as a contact, and record your mandate: none, open or exclusive.
- Keep the status current: Active, Under offer, Closed or Withdrawn.
- Assign an agent to each listing; agents see the listings they handle.`,
    },
    hi: {
      title: "रीसेल और किराये की लिस्टिंग",
      body: `लिस्टिंग वे प्रॉपर्टी हैं जिन्हें आप किसी मालिक के लिए बेचते या किराये पर देते हैं, डेवलपर के प्रोजेक्ट से अलग।

- लिस्टिंग को रीसेल (माँगी गई कीमत) या किराया (मासिक किराया और जमा राशि) के रूप में जोड़ें, जगह, आकार, फ़र्निशिंग और उपलब्ध होने की तारीख़ के साथ।
- मालिक को संपर्क के रूप में जोड़ें, और अपना मैंडेट दर्ज करें: कोई नहीं, खुला या एक्सक्लूसिव।
- स्थिति ताज़ा रखें: सक्रिय, ऑफ़र में, बंद या वापस ली गई।
- हर लिस्टिंग एक एजेंट को सौंपें; एजेंट अपनी लिस्टिंग देखते हैं।`,
    },
  },
  {
    slug: "holds-and-bookings",
    category: "GETTING_STARTED",
    tags: ["hold", "booking", "cancel", "payment schedule"],
    features: [],
    screens: ["bookings", "units"],
    en: {
      title: "Holds and bookings",
      body: `Hold: put an available unit on hold for a buyer from the unit's page. Nobody else can book it while the hold is active. A hold ends by itself after the hours you chose (or your company's default), or earlier if you release it. The home page warns you about holds ending within 24 hours.

Booking: book the unit from the buyer's deal with the booking amount and payment plan. The price, cost sheet and payment schedule are frozen at that moment, so later price changes do not affect this buyer. The payment schedule creates the buyer's due dates under Deadlines, and payment reminders follow from them.

Cancelling a booking needs a reason and records any refund amount your team decided. The unit becomes available again.`,
    },
    hi: {
      title: "होल्ड और बुकिंग",
      body: `होल्ड: यूनिट के पेज से किसी उपलब्ध यूनिट को खरीदार के लिए होल्ड पर रखें। होल्ड सक्रिय रहने तक कोई और उसे बुक नहीं कर सकता। होल्ड आपके चुने घंटों (या कंपनी की डिफ़ॉल्ट सेटिंग) के बाद अपने-आप ख़त्म होता है, या आप पहले छोड़ सकते हैं। होम पेज 24 घंटे में ख़त्म होने वाले होल्ड की चेतावनी देता है।

बुकिंग: खरीदार की डील से बुकिंग राशि और भुगतान योजना के साथ यूनिट बुक करें। उसी समय कीमत, कॉस्ट शीट और भुगतान अनुसूची तय हो जाती है, इसलिए बाद में कीमत बदलने से इस खरीदार पर असर नहीं पड़ता। भुगतान अनुसूची से खरीदार की देय तारीख़ें समय-सीमाओं में बनती हैं, और उन्हीं से भुगतान रिमाइंडर जाते हैं।

बुकिंग रद्द करने के लिए कारण चाहिए, और आपकी टीम का तय किया रिफ़ंड दर्ज होता है। यूनिट फिर से उपलब्ध हो जाती है।`,
    },
  },
  {
    slug: "channel-partners",
    category: "BROKERAGE",
    tags: ["channel partners", "brokers", "registration", "protection"],
    features: [],
    screens: ["partners", "partner-portal"],
    en: {
      title: "Channel partners and lead registration",
      body: `Channel partners are broker firms that bring you buyers. Open Brokerage to add a partner firm with its contact person, RERA agent number and commission terms, and set its status: Applied, Empanelled, Suspended or Ended.

People from a partner firm sign in with their own Google account and see only their firm's records in the partner portal: the customers they registered, their deals, site visits and bookings.

When a partner registers a customer, that customer is protected for the firm for your protection period. If someone else already has the customer, the partner is told so without being told who. Evidence such as a registration, a confirmed site visit or a booking is kept on the deal, so commission questions can be settled from facts.`,
    },
    hi: {
      title: "चैनल पार्टनर और लीड रजिस्ट्रेशन",
      body: `चैनल पार्टनर वे ब्रोकर फ़र्म हैं जो आपके पास खरीदार लाती हैं। Brokerage खोलकर पार्टनर फ़र्म को उसके संपर्क व्यक्ति, RERA एजेंट नंबर और कमीशन शर्तों के साथ जोड़ें, और उसकी स्थिति तय करें: आवेदन, सूचीबद्ध, निलंबित या समाप्त।

पार्टनर फ़र्म के लोग अपने Google खाते से साइन इन करते हैं और पार्टनर पोर्टल में केवल अपनी फ़र्म के रिकॉर्ड देखते हैं: उनके रजिस्टर किए ग्राहक, उनकी डील, साइट विज़िट और बुकिंग।

जब पार्टनर किसी ग्राहक को रजिस्टर करता है, तो वह ग्राहक आपकी सुरक्षा अवधि तक उस फ़र्म के लिए सुरक्षित रहता है। अगर ग्राहक पहले से किसी और के पास है, तो पार्टनर को यह बताया जाता है, पर यह नहीं कि किसके पास। रजिस्ट्रेशन, पुष्ट साइट विज़िट या बुकिंग जैसे सबूत डील पर रखे जाते हैं, ताकि कमीशन के सवाल तथ्यों से सुलझें।`,
    },
  },
  {
    slug: "your-account-and-sign-in",
    category: "SECURITY",
    tags: ["sign in", "google", "sessions", "account"],
    features: [],
    screens: ["account"],
    en: {
      title: "Your account and signing in",
      body: `Everyone signs in with Google; there is no separate Eigen Estate password. Use the Google account your invitation was sent to.

- Your name and the menu under it (top right) hold your profile, your sessions, light or dark theme, and Log out.
- My sessions lists every device signed in to your account. Sign out any device you do not recognise.
- If you belong to more than one company, switch between them with the company name at the top left.
- Some actions, like handing over company ownership, ask you to sign in again first.
- Lost access to your Google account? Ask your company's Owner or Admin to invite your new address.`,
    },
    hi: {
      title: "आपका खाता और साइन इन",
      body: `सब Google से साइन इन करते हैं; Eigen Estate का अलग पासवर्ड नहीं है। वही Google खाता इस्तेमाल करें जिस पर आपका निमंत्रण आया था।

- ऊपर दाईं ओर आपके नाम के मेन्यू में आपकी प्रोफ़ाइल, आपके सेशन, लाइट या डार्क थीम और लॉग आउट हैं।
- My sessions आपके खाते में साइन इन हर डिवाइस दिखाता है। जिस डिवाइस को आप नहीं पहचानते, उसे साइन आउट करें।
- अगर आप एक से ज़्यादा कंपनियों में हैं, तो ऊपर बाईं ओर कंपनी के नाम से बदलें।
- कुछ काम, जैसे कंपनी का स्वामित्व सौंपना, पहले दोबारा साइन इन माँगते हैं।
- Google खाते की पहुँच खो गई? अपनी कंपनी के ओनर या एडमिन से नए पते पर निमंत्रण भेजने को कहें।`,
    },
  },
  {
    slug: "notifications-bell",
    category: "TEAM",
    tags: ["notifications", "alerts", "bell"],
    features: [],
    screens: ["notifications", "home"],
    en: {
      title: "Notifications (the bell)",
      body: `The bell at the top right shows alerts for you: a new lead assigned to you, a visit coming up, a hold ending, a document to review, a buyer waiting for a person in the Inbox, and similar. The number on the bell counts the ones you have not read.

Click an alert to open the record it is about; it is then marked as read. Use "Mark all as read" to clear the count, or open the full list to see older alerts. Alerts for your team only go to the people whose records they concern.`,
    },
    hi: {
      title: "सूचनाएँ (घंटी)",
      body: `ऊपर दाईं ओर की घंटी आपके लिए अलर्ट दिखाती है: आपको सौंपी गई नई लीड, आने वाली विज़िट, ख़त्म होता होल्ड, समीक्षा के लिए दस्तावेज़, इनबॉक्स में व्यक्ति का इंतज़ार करता खरीदार, और ऐसे ही। घंटी पर संख्या बिना पढ़े अलर्ट गिनती है।

अलर्ट पर क्लिक करके उसका रिकॉर्ड खोलें; वह पढ़ा हुआ चिह्नित हो जाता है। गिनती साफ़ करने के लिए "Mark all as read" चुनें, या पुराने अलर्ट देखने के लिए पूरी सूची खोलें। टीम के अलर्ट केवल उन्हीं लोगों को जाते हैं जिनके रिकॉर्ड से वे जुड़े हैं।`,
    },
  },
];

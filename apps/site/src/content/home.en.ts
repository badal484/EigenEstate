/**
 * English home page copy, taken word for word from the approved design
 * (brand/landing/landing-design.dc.html). Names in the product scenes are demo data.
 * No testimonials, logos, ratings or invented numbers (website honesty rules).
 */
import type { HomeContent } from "./home.types";

const p = (slug: string) => `/en/${slug}`;

export const homeEn: HomeContent = {
  meta: {
    title: "Eigen Estate — AI property advisor for Indian real estate",
    description:
      "AI property advisor for Indian brokerages and developers: answers calls, WhatsApp and chat in 11 Indian languages, qualifies buyers and books callbacks.",
  },
  nav: {
    homeLabel: "Eigen Estate home",
    sections: [
      { label: "Product", href: "#product" },
      { label: "Languages", href: "#languages" },
      { label: "Who it's for", href: "#who" },
      { label: "Built for India", href: "#india" },
      { label: "Pricing", href: "#pricing" },
    ],
    signIn: "Sign in",
    openApp: "Go to dashboard",
    bookDemo: "Book a demo",
    menu: "Menu",
  },
  hero: {
    badgeTag: "New",
    badge: "AI voice advisor in 11 Indian languages",
    titleLine1: "Your sales team,",
    titleLine2: "now fluent in",
    words: [
      "हिन्दी",
      "English",
      "தமிழ்",
      "मराठी",
      "বাংলা",
      "తెలుగు",
      "ಕನ್ನಡ",
      "ગુજરાતી",
      "മലയാളം",
      "ਪੰਜਾਬੀ",
      "ଓଡ଼ିଆ",
    ],
    srWord: "now fluent in 11 Indian languages",
    lead: "Eigen Estate is the AI property advisor for Indian brokerages, channel partners and developers. It picks up calls, replies on WhatsApp and chat, qualifies buyers and books callbacks and visits for your team, and keeps every deal, document and deadline in one workspace.",
    primaryCta: "Book a demo",
    secondaryCta: "Hear the advisor",
    checks: [
      "Consent and calling hours built in",
      "Data kept in India",
      "Books a callback with your team",
    ],
    sceneLabel:
      "Product preview: a WhatsApp conversation in Hindi, a live Tamil call and the deal it creates",
    chat: {
      initials: "PS",
      name: "Priya Sharma",
      channel: "WhatsApp · Hindi",
      aiTag: "AI advisor",
      messages: [
        { from: "buyer", text: "नमस्ते! वाकड में 80 लाख तक 2BHK चाहिए।" },
        {
          from: "advisor",
          text: "ज़रूर! Riverside Greens में 2BHK ₹78 लाख से शुरू हैं, कब्ज़ा दिसंबर 2027। क्या शनिवार सुबह 11 बजे साइट विज़िट बुक कर दूँ?",
        },
        { from: "buyer", text: "हाँ, बुक कर दीजिए", short: true },
      ],
      booked: "Site visit booked · Sat 12 Dec, 11:00",
    },
    call: {
      label: "LIVE CALL · TAMIL",
      time: "02:14",
      line: '"அடுத்த தவணை ஜனவரி 12 அன்று, ₹2,50,000."',
      translation:
        '"Your next instalment is due on 12 January: ₹2,50,000." · from her agreement, page 14',
    },
    deal: {
      label: "DEAL UPDATED",
      when: "just now",
      title: "Priya Sharma → Callback & visit scheduled",
      tags: ["2BHK", "Wakad", "Up to ₹80 L", "Home loan"],
      hotTag: "Hot lead",
    },
  },
  hear: {
    title: "Hear the advisor",
    body: "The same advisor, the same facts, in all 11 languages your buyers speak.",
    comingSoon: "Sample coming soon",
    voiceLabel: "Voice",
    female: "Female",
    male: "Male (Shubh)",
    play: "Play",
    pause: "Pause",
    samples: [
      { id: "hi", native: "हिन्दी", name: "Hindi", len: "0:17", aria: "Play Hindi sample" },
      {
        id: "en",
        native: "English",
        name: "Indian English",
        len: "0:17",
        aria: "Play English sample",
      },
      { id: "mr", native: "मराठी", name: "Marathi", len: "0:17", aria: "Play Marathi sample" },
      { id: "gu", native: "ગુજરાતી", name: "Gujarati", len: "0:17", aria: "Play Gujarati sample" },
      { id: "ta", native: "தமிழ்", name: "Tamil", len: "0:17", aria: "Play Tamil sample" },
      { id: "te", native: "తెలుగు", name: "Telugu", len: "0:17", aria: "Play Telugu sample" },
      { id: "kn", native: "ಕನ್ನಡ", name: "Kannada", len: "0:17", aria: "Play Kannada sample" },
      { id: "bn", native: "বাংলা", name: "Bengali", len: "0:17", aria: "Play Bengali sample" },
      { id: "ml", native: "മലയാളം", name: "Malayalam", len: "0:17", aria: "Play Malayalam sample" },
      { id: "pa", native: "ਪੰਜਾਬੀ", name: "Punjabi", len: "0:17", aria: "Play Punjabi sample" },
      { id: "or", native: "ଓଡ଼ିଆ", name: "Odia", len: "0:17", aria: "Play Odia sample" },
    ],
  },
  workspace: {
    overline: "ONE WORKSPACE",
    title: "From the first hello to the registered sale deed.",
    body: "Leads, conversations, calls, visits, bookings, payments and paperwork live in one place, so nothing falls through the gaps between WhatsApp, spreadsheets and phone calls.",
    steps: [
      {
        n: "01",
        tag: "Calls · WhatsApp · Chat",
        title: "Every enquiry answered",
        body: "Portal leads, website forms, missed calls and WhatsApp messages get a reply in minutes, in the buyer's language, at any hour.",
      },
      {
        n: "02",
        tag: "CRM",
        title: "Needs captured, never retyped",
        body: "Budget, location, BHK, timeline and loan plans go straight into the CRM. Nothing a person entered is ever overwritten.",
      },
      {
        n: "03",
        tag: "Visits · Bookings",
        title: "Visits and bookings in a tap",
        body: "Real slots, confirmations and reminders. Units are held and booked without any chance of double booking.",
      },
      {
        n: "04",
        tag: "Documents · Deadlines",
        title: "Paperwork that tracks itself",
        body: "Agreements become payment schedules, TDS dates and registration deadlines, each confirmed by your team.",
      },
    ],
  },
  showcase: {
    documents: {
      title: "Document Intelligence",
      body: "Forward any agreement, demand letter or sanction letter. Every date and amount comes with the exact sentence and page it came from. A person confirms; then it becomes a deadline.",
      source: "AGREEMENT FOR SALE · PAGE 14",
      quoteBefore: '"…the Promoter shall hand over possession of the Apartment on or before ',
      quoteMark: "31st December 2027",
      quoteAfter: ', with a grace period of six months…"',
      fieldName: "Possession date",
      fieldValue: " · 31 Dec 2027 (+6 months grace)",
      confirm: "Confirm",
      edit: "Edit",
      note: "Aadhaar numbers are masked before anything reads the page. Never legal advice.",
    },
    deadlines: {
      title: "Deadlines that remind themselves",
      body: "Instalments, TDS deposits, registration within four months, loan sanction expiry, rent lock-ins. Reminders go out before each date and stop the moment the receipt arrives.",
      items: [
        {
          mon: "DEC",
          day: "28",
          what: "Instalment 4 · ₹4,10,000",
          who: "Arjun Nair · A-0704",
          status: "Overdue",
          tone: "danger",
        },
        {
          mon: "JAN",
          day: "12",
          what: "Instalment 5 · ₹2,50,000",
          who: "Priya Sharma · B-1203",
          status: "Due in 3 days",
          tone: "warning",
        },
        {
          mon: "JAN",
          day: "30",
          what: "TDS deposit due",
          who: "Priya Sharma · buyer side",
          status: "Scheduled",
          tone: "info",
        },
        {
          mon: "FEB",
          day: "05",
          what: "Register sale deed",
          who: "Sunita Patil · C-0302",
          status: "Done",
          tone: "success",
        },
      ],
    },
    campaign: {
      title: "Campaigns that respect the rules",
      body: "WhatsApp, SMS, email and AI calls to your audience, with consent checked for every contact, calling hours enforced three times, and a second person approving every launch.",
      name: "Riverside Greens launch",
      count: "1,240 contacts",
      reach: [
        { pct: 72, label: "can be reached", tone: "reach" },
        { pct: 9, label: "no consent", tone: "consent" },
        { pct: 6, label: "opted out", tone: "optout" },
      ],
    },
    brokerage: {
      title: "Brokerage you can prove",
      body: "For channel partners: commission terms read from your agreement, invoices due the day a deal registers, and a signed evidence pack if a payout is ever disputed.",
      deal: "Deal B-1203 · registered",
      status: "Invoiceable",
      rule: "2% of agreement value",
      amount: "₹1,56,000",
      evidence: "Evidence pack: booking, visit proof, agreement, registration · signed",
    },
  },
  languages: {
    overline: "11 INDIAN LANGUAGES",
    title: "Speaks like your best advisor. In every language they think in.",
    body: 'Calls, WhatsApp, reminders and answers follow each buyer\'s language, including Hinglish and switching mid-conversation. Money is spoken the Indian way: "one crore twenty-five lakh", never digit by digit.',
    items: [
      { native: "English", name: "English", lang: "en" },
      { native: "हिन्दी", name: "Hindi", lang: "hi" },
      { native: "मराठी", name: "Marathi", lang: "mr" },
      { native: "ગુજરાતી", name: "Gujarati", lang: "gu" },
      { native: "தமிழ்", name: "Tamil", lang: "ta" },
      { native: "తెలుగు", name: "Telugu", lang: "te" },
      { native: "ಕನ್ನಡ", name: "Kannada", lang: "kn" },
      { native: "বাংলা", name: "Bengali", lang: "bn" },
      { native: "മലയാളം", name: "Malayalam", lang: "ml" },
      { native: "ਪੰਜਾਬੀ", name: "Punjabi", lang: "pa" },
      { native: "ଓଡ଼ିଆ", name: "Odia", lang: "or" },
    ],
  },
  who: {
    overline: "WHO IT'S FOR",
    title: "Built for the way Indian real estate actually sells.",
    panels: [
      {
        title: "Brokerages and channel partners",
        items: [
          "Answer every portal and WhatsApp lead within minutes, day or night",
          "Lead registration with a protection window, so your buyer stays yours",
          "Brokerage tracking and evidence packs for every booking",
          "Rental and resale reminders: lock-ins, renewals, due diligence",
        ],
        cta: "See it for brokerages",
        href: p("channel-partners"),
        tone: "soft",
      },
      {
        title: "Developers",
        items: [
          "Projects, towers and live unit inventory with holds that can't double-book",
          "Payment reminders from each buyer's own agreement, in their language",
          "Channel partner portal with clear attribution",
          "Service desk and snag lists from booking to possession",
        ],
        cta: "See it for developers",
        href: p("developers"),
        tone: "plain",
      },
    ],
  },
  trust: {
    overline: "BUILT FOR INDIA",
    title: "Careful with your buyers. Careful with the rules.",
    body: "Safety is part of the product, not a setting you have to remember.",
    items: [
      {
        title: "Consent before every message",
        body: "Every call, WhatsApp, SMS and email is checked against the buyer's consent and your do-not-contact list at the moment it is sent.",
      },
      {
        title: "Calling hours, enforced",
        body: 'AI calls never go out before 9 am or after 9 pm India time, on holidays you set, or when someone says "don\'t call me".',
      },
      {
        title: "Aadhaar masked on arrival",
        body: "ID numbers are blacked out before any system or AI reads a document. Only the masked copy is kept.",
      },
      {
        title: "Your data stays in India",
        body: "Customer data, documents and recordings are stored in India, encrypted with keys unique to your company.",
      },
      {
        title: "Every company sealed off",
        body: "One company can never see another's data. Agents and partners see only the records they are allowed to.",
      },
      {
        title: "Facts, not guesses",
        body: "The advisor only states prices, dates and amounts it can back with your data, and hands over to a person when it isn't sure.",
      },
    ],
  },
  pricing: {
    overline: "PRICING",
    title: "Plans for brokerages, channel partners and developers",
    body: "Every plan starts with a demo and a pilot on your own leads. Prices exclude GST; extra AI call minutes and AI replies are paid from a prepaid wallet. WhatsApp and SMS go out from your own accounts, so Meta and your SMS provider bill you directly.",
    placeholderPrice: "[YOUR PRICE]",
    fromPrefix: "From ",
    hiddenPriceLabel: "Talk to us",
    customPrice: "Custom",
    perMonth: "/ month",
    secondaryPrompt: "Already spoke to our team?",
    secondaryCta: "Create your workspace",
    plans: [
      {
        code: "STARTER",
        name: "Starter",
        badge: "",
        desc: "For small brokerages getting every lead answered.",
        items: [
          "AI advisor on WhatsApp and web chat, 200 replies a month (11 languages)",
          "AI voice calls pay as you go (₹11 a minute from your wallet)",
          "CRM, site visits, bookings, campaigns and document reading",
          "3 team members included (₹799 each extra)",
        ],
        cta: "Book a demo",
        ctaTarget: "demo",
        featured: false,
      },
      {
        code: "GROWTH",
        name: "Growth",
        badge: "MOST TEAMS",
        desc: "For growing teams that want calls, campaigns and documents.",
        items: [
          "Everything in Starter",
          "400 AI call minutes and 500 AI replies a month",
          "Channel partner brokerage tracker",
          "10 team members and 1 phone number included",
        ],
        cta: "Book a demo",
        ctaTarget: "demo",
        featured: true,
      },
      {
        code: "ENTERPRISE",
        name: "Enterprise",
        badge: "",
        desc: "For developers and large networks with many projects.",
        items: [
          "Everything in Growth",
          "1,200 AI call minutes and 1,500 AI replies a month",
          "Buyer service desk and snag lists",
          "30 team members, onboarding and setup with our team",
        ],
        cta: "Book a demo",
        ctaTarget: "demo",
        featured: false,
      },
    ],
  },
  faq: {
    title: "Questions buyers' advisors ask us",
    items: [
      {
        q: "Will buyers know they are talking to an AI?",
        a: "Yes, whenever asked. The advisor never claims to be human, always answers truthfully if asked whether it is an AI, and hands over or books a callback with your team when the buyer asks for a person.",
      },
      {
        q: "Which languages does it speak?",
        a: "English, Hindi, Marathi, Gujarati, Tamil, Telugu, Kannada, Bengali, Malayalam, Punjabi and Odia, including mixed speech like Hinglish.",
      },
      {
        q: "Can it make promises about prices or discounts?",
        a: "No. It quotes only from your active price list, never offers discounts, and never gives legal, tax or investment advice.",
      },
      {
        q: "Do I have to switch from my current CRM?",
        a: "No. You can use Eigen Estate as your CRM, or keep yours and let confirmed updates flow into it.",
      },
      {
        q: "Where is our data stored?",
        a: "In India, encrypted with your company's own keys. You can export or delete your data at any time.",
      },
      {
        q: "How long does setup take?",
        a: "Most teams connect WhatsApp, add a project and go live in a day. Phone numbers and WhatsApp approval can take longer because of provider checks.",
      },
    ],
  },
  demo: {
    title: "See your own leads answered in their language.",
    body: "A 30-minute walkthrough with your projects and your languages. We'll show it working with your own projects on the call.",
    cta: "Book a demo",
    writeTo: "or write to",
    email: "badalkumar@eigenestate.com",
  },
  footer: {
    tagline: "The AI property advisor for Indian real estate. Made in India.",
    email: "badalkumar@eigenestate.com",
    columns: [
      {
        title: "PRODUCT",
        links: [
          { label: "AI advisor", href: p("features#advisor") },
          { label: "Voice calls", href: p("features#advisor") },
          { label: "CRM", href: p("features#crm") },
          { label: "Campaigns", href: "/en#campaigns" },
          { label: "Documents", href: p("features#documents") },
        ],
      },
      {
        title: "COMPANY",
        links: [
          { label: "About", href: p("about") },
          { label: "Security and privacy", href: p("security") },
          { label: "Contact", href: p("contact") },
          { label: "Book a demo", href: p("demo") },
        ],
      },
      {
        title: "LEGAL",
        links: [
          { label: "Privacy notice", href: p("legal/privacy") },
          { label: "Terms", href: p("legal/terms") },
          { label: "Grievance officer", href: p("legal/grievance-officer") },
          { label: "Cookie notice", href: p("legal/cookies") },
          { label: "Refunds and cancellation", href: p("legal/refunds") },
        ],
      },
    ],
    copyright: "© 2026 Eigen Estate. All rights reserved.",
    dataNote: "Your data is stored in India.",
  },
};

/** Shape of the home page content. One file per language (today: English only, owner's choice). */
export type StatusTone = "danger" | "warning" | "info" | "success";

export interface HomeLink {
  label: string;
  href: string;
}

export interface HomeContent {
  meta: { title: string; description: string };
  nav: {
    homeLabel: string;
    sections: HomeLink[];
    signIn: string;
    /** Shown instead of "Sign in" to someone already signed in. */
    openApp: string;
    bookDemo: string;
    menu: string;
  };
  hero: {
    badgeTag: string;
    badge: string;
    titleLine1: string;
    titleLine2: string;
    /** Native-script language names; the first one shows before any script runs. */
    words: string[];
    /** Static text for screen readers instead of the rotating word. */
    srWord: string;
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    checks: string[];
    sceneLabel: string;
    chat: {
      initials: string;
      name: string;
      channel: string;
      aiTag: string;
      /** `short`: a one-line reply, shown without the fixed line height (as in the design). */
      messages: Array<{ from: "buyer" | "advisor"; text: string; short?: boolean }>;
      booked: string;
    };
    call: { label: string; time: string; line: string; translation: string };
    deal: { label: string; when: string; title: string; tags: string[]; hotTag: string };
  };
  hear: {
    title: string;
    body: string;
    comingSoon: string;
    /** The voice switch: the label and its two choices. */
    voiceLabel: string;
    female: string;
    male: string;
    play: string;
    pause: string;
    samples: Array<{ id: string; native: string; name: string; len: string; aria: string }>;
  };
  workspace: {
    overline: string;
    title: string;
    body: string;
    steps: Array<{ n: string; tag: string; title: string; body: string }>;
  };
  showcase: {
    documents: {
      title: string;
      body: string;
      source: string;
      quoteBefore: string;
      quoteMark: string;
      quoteAfter: string;
      fieldName: string;
      fieldValue: string;
      confirm: string;
      edit: string;
      note: string;
    };
    deadlines: {
      title: string;
      body: string;
      items: Array<{
        mon: string;
        day: string;
        what: string;
        who: string;
        status: string;
        tone: StatusTone;
      }>;
    };
    campaign: {
      title: string;
      body: string;
      name: string;
      count: string;
      reach: Array<{ pct: number; label: string; tone: "reach" | "consent" | "optout" }>;
    };
    brokerage: {
      title: string;
      body: string;
      deal: string;
      status: string;
      rule: string;
      amount: string;
      evidence: string;
    };
  };
  languages: {
    overline: string;
    title: string;
    body: string;
    items: Array<{ native: string; name: string; lang: string }>;
  };
  who: {
    overline: string;
    title: string;
    panels: Array<{
      title: string;
      items: string[];
      cta: string;
      href: string;
      tone: "soft" | "plain";
    }>;
  };
  trust: {
    overline: string;
    title: string;
    body: string;
    items: Array<{ title: string; body: string }>;
  };
  pricing: {
    overline: string;
    title: string;
    body: string;
    placeholderPrice: string;
    fromPrefix: string;
    hiddenPriceLabel: string;
    customPrice: string;
    perMonth: string;
    secondaryPrompt: string;
    secondaryCta: string;
    gstNote: string;
    yearlyPrefix: string;
    yearlySuffix: string;
    includedTitle: string;
    afterTitle: string;
    fullPricing: HomeLink;
    plans: Array<{
      code: "STARTER" | "GROWTH" | "ENTERPRISE";
      name: string;
      badge: string;
      desc: string;
      stats: Array<{ value: string; label: string }>;
      items: string[];
      after: string;
      cta: string;
      ctaTarget: "signup" | "demo";
      featured: boolean;
    }>;
  };
  faq: { title: string; items: Array<{ q: string; a: string }> };
  demo: { title: string; body: string; cta: string; writeTo: string; email: string };
  footer: {
    tagline: string;
    email: string;
    columns: Array<{ title: string; links: HomeLink[] }>;
    copyright: string;
    dataNote: string;
  };
}

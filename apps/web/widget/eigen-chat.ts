/**
 * Eigen Estate web chat widget: one script tag on a customer's website.
 *
 *   <script src="https://app.example.com/widget/eigen-chat.js"
 *           data-site-key="sk_..." data-api="https://api.example.com" async></script>
 *
 * Optional: data-locale="hi" (starting language; otherwise the browser's language).
 *
 * Plain TypeScript, no libraries, everything inside a Shadow DOM so the website's styles and
 * ours never mix. Every text from the server or the visitor is shown with textContent (never
 * as HTML). Texts come from the web app's language files (widget.*), injected at build time.
 */

export type WidgetTexts = Record<string, Record<string, string>>;
declare const __EIGEN_WIDGET_TEXTS__: WidgetTexts | undefined;

interface Config {
  enabled: boolean;
  advisorName: string;
  companyName: string;
  color: string;
  logoUrl: string | null;
  privacyUrl: string | null;
  languages: string[];
  consentText: Record<string, string>;
  consentVersion: string;
  greeting: Record<string, string>;
  offline: boolean;
  whatsappNumber: string | null;
}

interface ChatMessage {
  id: string;
  role: "CUSTOMER" | "ADVISOR" | "HUMAN";
  text: string;
  quickReplies: string[];
  media: { name: string; type: string; url: string | null } | null;
  createdAt: string;
}

export interface WidgetOptions {
  siteKey: string;
  api: string;
  /** Where the widget is attached (default: document.body). */
  host?: HTMLElement;
  texts?: WidgetTexts;
  fetch?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Polling interval while a person answers (ms). */
  pollMs?: number;
  /** Starting language (data-locale); else the browser's language. */
  locale?: string;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const safeUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

/** Splits a server-sent events body into { event, data } items (complete ones only). */
export function parseSse(buffer: string): {
  events: Array<{ event: string; data: string }>;
  rest: string;
} {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events = parts
    .map((block) => {
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      return { event, data: data.join("\n") };
    })
    .filter((e) => e.data !== "");
  return { events, rest };
}

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; font-family: "Inter", "Noto Sans Devanagari", "Noto Sans", system-ui, -apple-system, sans-serif; }
.launcher { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; border: 0; border-radius: 9999px;
  padding: 12px 18px; color: #ffffff; background: var(--c, #0b0b0c); font-size: 14px; font-weight: 600; cursor: pointer;
  box-shadow: 0 8px 24px rgba(11,11,12,.14), 0 2px 6px rgba(11,11,12,.08); }
.launcher:focus-visible, button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, a:focus-visible
  { outline: 2px solid #c2410c; outline-offset: 2px; }
.panel { position: fixed; right: 20px; bottom: 80px; z-index: 2147483000; width: min(380px, calc(100vw - 24px));
  height: min(600px, calc(100vh - 110px)); background: #ffffff; color: #0b0b0c; border: 1px solid #e4e2dd; border-radius: 16px; display: flex;
  flex-direction: column; overflow: hidden; box-shadow: 0 8px 24px rgba(11,11,12,.10), 0 2px 6px rgba(11,11,12,.06); font-size: 14px; }
.panel[hidden] { display: none; }
@media (max-width: 480px) { .panel { right: 0; bottom: 0; width: 100vw; height: 100vh; border-radius: 0; } }
header { background: var(--c, #0b0b0c); color: #ffffff; padding: 12px 14px; display: flex; align-items: center; gap: 10px; }
header img { width: 28px; height: 28px; border-radius: 6px; background: #ffffff; object-fit: contain; }
header .t { flex: 1; min-width: 0; }
header .n { font-weight: 600; font-size: 15px; }
header .s { font-size: 12px; opacity: .9; }
header button { background: transparent; border: 0; color: #ffffff; font-size: 22px; cursor: pointer; line-height: 1; }
.body { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #fafaf8; }
.notice { font-size: 12px; color: #5c5a55; background: #ffffff; border: 1px solid #e4e2dd; border-radius: 10px; padding: 8px; }
.msg { max-width: 85%; padding: 8px 12px; border-radius: 16px; white-space: pre-wrap; word-wrap: break-word; line-height: 1.45; }
.msg.CUSTOMER { align-self: flex-end; background: var(--c, #0b0b0c); color: #ffffff; border-bottom-right-radius: 4px; }
.msg.ADVISOR { align-self: flex-start; background: #ffedd5; color: #0b0b0c; border: 1px solid #fed7aa; border-bottom-left-radius: 4px; }
.msg.HUMAN { align-self: flex-start; background: #ffffff; color: #0b0b0c; border: 1px solid #e4e2dd; border-bottom-left-radius: 4px; }
.msg .who { display: block; font-size: 11px; color: #5c5a55; margin-bottom: 2px; }
.msg a { color: inherit; text-decoration: underline; }
.quick { display: flex; flex-wrap: wrap; gap: 6px; }
.quick button { border: 1px solid #8f8b83; color: #0b0b0c; background: #ffffff; border-radius: 9999px; padding: 5px 12px; cursor: pointer; font-size: 13px; }
.typing { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: #5c5a55; font-style: italic; margin: 0; }
.ee-w-mark { position: relative; width: 22px; aspect-ratio: 364/252; display: inline-block; flex-shrink: 0; color: #0b0b0c; }
.ee-w-lay { position: absolute; inset: 0; background-color: currentColor; -webkit-mask-size: 100% 100%; mask-size: 100% 100%; -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat; }
.ee-w-mark { --ee-low: url("data:image/webp;base64,UklGRlABAABXRUJQVlA4TEMBAAAvVwAPEEdAJm2Tt8y/3tkgk7bJW+Zf79S2bcPIW0n+f9eK2jZiyp/ezdc+HKcAbP//CBIGNXO4cgDObUurkxN/ZebFWuItDmW89t6A2qld/neSb2aooIvo/wRgHfEf+PKr/hhfogiirR8itz/B5bBmm7a4PRNrDJcFsb4zWMZintHdxmLeRV8U+6SuLY6ox+J4pyt6ZFWX4rhCHTtUc6oDcfxAHTusUR+K/RR90ax6hX4sgUfXN6HPWFYCqvjHASu/Qwk88iuHyNotDpKjZ5+xaI/7C+sc5EWkl7sd7XPMQVFkAjB2uwNEuuy88MpARyS7i7JPFcjLPfsLLndAqUrg2CULxMkQ2g5d4LZKeMEuBXTuFGOzKkA+q6BtldwaoS7aHEVbT7plbJJmO6djbLHGvqOb4DkuKKb43o7qtdquau+J/QA="); --ee-top: url("data:image/webp;base64,UklGRmoBAABXRUJQVlA4TF4BAAAvVwAPEH+gppEU6HCOSVTQHdWPDTWNpECHc0yigu6ofpQGQMLAZ/zfvcI2IyqKbYPyCfJGAmMvjYbKWXoBQO7smZd3j38HQABoEZYIl5wh68j6iKZ70iyoKgMUbbtVK//CnX9h3amQqA71ChZdsq4TcSfqLBgCQ2AIMAMGwfOsxcqEiP5PACIp6K/u7QQuh8hn5dhCRyP0fcuCawOITQteYYCcWnSf+jhm4TXiYtth2ATh1pKF14uLchR2/ePTkoW/KryUo7DrZnFpycKfCC/lKGwB4tKSRV/XKLxfUkTt1n7AracWvFxDcfG7+OVqddY5KBC49dHMbHmwBW4K3NTCzIYBqlvg1wez3R5QBX9PLcx6oEj5/WDWC0VKamEjaENOLdlKiyKpHFotkZST9kzJIvsrLYKkVKsjsn6cLFDStB3WKbJSF4g8a3WteWSRSEv2aqJxkTx4IzJLJuI/Qw=="); }
.ee-w-low { -webkit-mask-image: var(--ee-low); mask-image: var(--ee-low); animation: ee-w-sweep 2.4s cubic-bezier(.22,.8,.24,1) infinite; }
.ee-w-top { -webkit-mask-image: var(--ee-top); mask-image: var(--ee-top); animation: ee-w-sweep 2.4s cubic-bezier(.22,.8,.24,1) .16s infinite; }
@keyframes ee-w-sweep { 0% { clip-path: inset(0 100% 0 0); transform: translateX(-10%); opacity: 0; } 8% { opacity: 1; } 30%, 72% { clip-path: inset(0 0 0 0); transform: translateX(0); opacity: 1; } 92%, 100% { clip-path: inset(0 0 0 100%); transform: translateX(8%); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .ee-w-low, .ee-w-top { animation: none; clip-path: none; opacity: 1; transform: none; } .ee-w-mark { animation: ee-w-breathe 2s ease-in-out infinite; } @keyframes ee-w-breathe { 50% { opacity: .55; } } }
form.composer { display: flex; gap: 6px; padding: 8px; border-top: 1px solid #e4e2dd; background: #ffffff; align-items: flex-end; }
form.composer textarea { flex: 1; resize: none; border: 1px solid #8f8b83; border-radius: 10px; padding: 8px; font-size: 14px; max-height: 96px; color: #0b0b0c; }
.btn { border: 0; border-radius: 9999px; padding: 9px 14px; background: var(--c, #0b0b0c); color: #ffffff; cursor: pointer; font-size: 14px; font-weight: 600; }
.btn.ghost { background: #ffffff; color: #0b0b0c; border: 1px solid #8f8b83; }
.btn[disabled] { opacity: .4; cursor: default; }
.screen { padding: 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; flex: 1; background: #fafaf8; }
.screen label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #0b0b0c; }
.screen label.check { flex-direction: row; align-items: flex-start; gap: 8px; }
.screen input[type=text], .screen input[type=tel], .screen textarea, .screen select { border: 1px solid #8f8b83; border-radius: 10px; padding: 8px; font-size: 14px; background: #ffffff; color: #0b0b0c; }
.error { color: #b91c1c; font-size: 13px; }
.wa { display: block; text-align: center; padding: 6px; font-size: 13px; color: #15803d; background: #ffffff; border-top: 1px solid #e4e2dd; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;

type El = HTMLElement;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | boolean | undefined> = {},
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "text") el.textContent = String(v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

export class EigenChatWidget {
  readonly root: ShadowRoot;
  private config: Config | null = null;
  private locale = "en";
  private token: string | null = null;
  private messages: ChatMessage[] = [];
  private busy = false;
  private withTeam = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private panel!: El;
  private launcher!: HTMLButtonElement;
  private readonly fetchFn: typeof fetch;
  private readonly store: WidgetOptions["storage"];
  private readonly storeKey: string;

  constructor(private readonly options: WidgetOptions) {
    const container = h("div", { "data-eigen-chat": "" });
    (options.host ?? document.body).append(container);
    this.root = container.attachShadow({ mode: "open" });
    this.fetchFn = options.fetch ?? fetch.bind(window);
    this.store = options.storage ?? safeSessionStorage();
    this.storeKey = `eigen-chat:${options.siteKey}`;
    this.locale = (options.locale || navigator.language || "en").slice(0, 2).toLowerCase();
  }

  private texts(): Record<string, string> {
    const all =
      this.options.texts ??
      (typeof __EIGEN_WIDGET_TEXTS__ !== "undefined" ? __EIGEN_WIDGET_TEXTS__ : {});
    return { ...(all.en ?? {}), ...(all[this.locale] ?? {}) };
  }

  t(key: string, values: Record<string, string> = {}): string {
    const text = this.texts()[key] ?? key;
    return text.replace(/{{\s*(\w+)\s*}}/g, (_m, name: string) => values[name] ?? "");
  }

  private url(path: string) {
    return `${this.options.api.replace(/\/$/, "")}/api/v1/public/advisor${path}`;
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.token) headers.set("x-widget-token", this.token);
    if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
    const res = await this.fetchFn(this.url(path), { ...init, headers, credentials: "omit" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
      throw new WidgetError(body.error?.code ?? "ERROR", res.status);
    }
    return (await res.json()) as T;
  }

  /** Loads the settings; shows nothing at all when the chat is off and there is no WhatsApp. */
  async start(): Promise<void> {
    try {
      this.config = await this.call<Config>(
        `/config?siteKey=${encodeURIComponent(this.options.siteKey)}`,
      );
    } catch {
      return;
    }
    const c = this.config;
    if (!c.languages.includes(this.locale)) this.locale = c.languages[0] ?? "en";
    if (!c.enabled && !c.whatsappNumber) return;
    const style = h("style");
    style.textContent = STYLE;
    const color = HEX.test(c.color) ? c.color : "#4f46e5";
    const wrap = h("div");
    wrap.style.setProperty("--c", color);
    this.launcher = h("button", {
      class: "launcher",
      type: "button",
      "aria-haspopup": "dialog",
      "aria-expanded": "false",
      text: this.t("open"),
    });
    this.launcher.addEventListener("click", () => this.toggle());
    this.panel = h("div", {
      class: "panel",
      role: "dialog",
      "aria-label": this.t("title", { name: c.advisorName || c.companyName }),
      hidden: true,
    });
    this.panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.toggle(false);
    });
    wrap.append(this.launcher, this.panel);
    this.root.append(style, wrap);
    const saved = this.store?.getItem(this.storeKey);
    if (saved) {
      try {
        const s = JSON.parse(saved) as { token: string; locale: string };
        this.token = s.token;
        this.locale = s.locale;
      } catch {
        this.store?.removeItem(this.storeKey);
      }
    }
  }

  async toggle(open = this.panel.hidden): Promise<void> {
    this.panel.hidden = !open;
    this.launcher.setAttribute("aria-expanded", String(open));
    if (!open) {
      this.stopPolling();
      this.launcher.focus();
      return;
    }
    await this.render();
  }

  private header(): El {
    const c = this.config!;
    const close = h("button", { type: "button", "aria-label": this.t("close"), text: "×" });
    close.addEventListener("click", () => this.toggle(false));
    const logo = safeUrl(c.logoUrl);
    return h(
      "header",
      {},
      logo ? h("img", { src: logo, alt: "" }) : null,
      h(
        "div",
        { class: "t" },
        h("div", { class: "n", text: c.advisorName || c.companyName }),
        h("div", { class: "s", text: this.withTeam ? this.t("withTeam") : c.companyName }),
      ),
      close,
    );
  }

  private whatsappLink(): El | null {
    const n = this.config?.whatsappNumber;
    if (!n || !/^\d{8,15}$/.test(n)) return null;
    return h("a", {
      class: "wa",
      href: `https://wa.me/${n}`,
      target: "_blank",
      rel: "noopener noreferrer",
      text: this.t("whatsapp"),
    });
  }

  async render(): Promise<void> {
    const c = this.config!;
    this.panel.replaceChildren(this.header());
    if (!c.enabled || (c.offline && !this.token)) return this.renderOffline();
    if (!this.token) return this.renderConsent();
    try {
      const t = await this.call<{ items: ChatMessage[]; withTeam: boolean }>("/messages");
      this.messages = t.items;
      this.withTeam = t.withTeam;
    } catch (e) {
      if (e instanceof WidgetError && e.code === "WIDGET_TOKEN_INVALID") {
        this.forget();
        return this.render();
      }
    }
    this.renderChat();
  }

  private renderConsent(): void {
    const c = this.config!;
    const err = h("p", { class: "error", role: "alert" });
    const select = h("select", { "aria-label": this.t("language") });
    for (const code of c.languages) {
      const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
      select.append(h("option", { value: code, text: name, selected: code === this.locale }));
    }
    select.addEventListener("change", () => {
      this.locale = select.value;
      this.render();
    });
    const box = h("input", { type: "checkbox", required: true });
    const honeypot = h("input", {
      type: "text",
      name: "website",
      tabindex: "-1",
      autocomplete: "off",
      "aria-hidden": "true",
      class: "sr",
    });
    const consentText = c.consentText[this.locale] || c.consentText.en || this.t("consentDefault");
    const privacy = safeUrl(c.privacyUrl);
    const startBtn = h("button", { class: "btn", type: "submit", text: this.t("start") });
    const form = h(
      "form",
      { class: "screen" },
      h("p", { class: "notice", text: this.t("aiNotice") }),
      h("label", {}, this.t("language"), select),
      h("label", { class: "check" }, box, h("span", { text: consentText })),
      privacy
        ? h("a", {
            href: privacy,
            target: "_blank",
            rel: "noopener noreferrer",
            text: this.t("privacy"),
          })
        : null,
      honeypot,
      err,
      startBtn,
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!box.checked) {
        err.textContent = this.t("consentRequired");
        return;
      }
      startBtn.disabled = true;
      try {
        const s = await this.call<{ token: string; sessionId: string }>("/session", {
          method: "POST",
          body: JSON.stringify({
            siteKey: this.options.siteKey,
            locale: this.locale,
            consent: true,
            website: honeypot.value,
          }),
        });
        this.token = s.token;
        this.store?.setItem(this.storeKey, JSON.stringify({ token: s.token, locale: this.locale }));
        await this.render();
      } catch (error) {
        err.textContent = this.errorText(error);
        startBtn.disabled = false;
      }
    });
    this.panel.append(form, this.whatsappLink() ?? "");
  }

  private renderOffline(): void {
    const err = h("p", { class: "error", role: "alert" });
    const name = h("input", {
      type: "text",
      required: true,
      autocomplete: "name",
      maxlength: "120",
    });
    const phone = h("input", { type: "tel", required: true, autocomplete: "tel", maxlength: "30" });
    const message = h("textarea", { rows: "3", maxlength: "1000" });
    const box = h("input", { type: "checkbox", required: true });
    const honeypot = h("input", {
      type: "text",
      tabindex: "-1",
      autocomplete: "off",
      "aria-hidden": "true",
      class: "sr",
    });
    const c = this.config!;
    const submit = h("button", { class: "btn", type: "submit", text: this.t("submit") });
    const form = h(
      "form",
      { class: "screen" },
      h("p", { text: this.t("offlineIntro") }),
      h("label", {}, this.t("name"), name),
      h("label", {}, this.t("phone"), phone),
      h("label", {}, this.t("message"), message),
      h(
        "label",
        { class: "check" },
        box,
        h("span", {
          text: c.consentText[this.locale] || c.consentText.en || this.t("consentDefault"),
        }),
      ),
      honeypot,
      err,
      submit,
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!box.checked) {
        err.textContent = this.t("consentRequired");
        return;
      }
      submit.disabled = true;
      try {
        await this.call("/offline", {
          method: "POST",
          body: JSON.stringify({
            siteKey: this.options.siteKey,
            name: name.value,
            phone: phone.value,
            message: message.value,
            locale: this.locale,
            consent: true,
            website: honeypot.value,
          }),
        });
        form.replaceChildren(h("p", { role: "status", text: this.t("offlineThanks") }));
      } catch (error) {
        err.textContent = this.errorText(error);
        submit.disabled = false;
      }
    });
    this.panel.append(form, this.whatsappLink() ?? "");
  }

  private messageEl(m: ChatMessage): El {
    const who =
      m.role === "CUSTOMER"
        ? null
        : h("span", { class: "who", text: m.role === "HUMAN" ? this.t("team") : this.t("ai") });
    const el = h("div", { class: `msg ${m.role}` }, who, h("span", { text: m.text }));
    if (m.media) {
      const href = safeUrl(m.media.url);
      el.append(
        h("br"),
        href
          ? h("a", { href, target: "_blank", rel: "noopener noreferrer", text: m.media.name })
          : h("span", { text: m.media.name }),
      );
    }
    return el;
  }

  private renderChat(): void {
    const body = h("div", { class: "body", role: "log", "aria-live": "polite" });
    body.append(h("p", { class: "notice", text: this.t("aiNotice") }));
    const greeting = this.config!.greeting[this.locale];
    if (greeting && !this.messages.length) {
      body.append(
        this.messageEl({
          id: "greeting",
          role: "ADVISOR",
          text: greeting,
          quickReplies: [],
          media: null,
          createdAt: "",
        }),
      );
    }
    for (const m of this.messages) body.append(this.messageEl(m));
    const last = this.messages.at(-1);
    if (last?.role === "ADVISOR" && last.quickReplies.length) {
      const quick = h("div", { class: "quick" });
      for (const q of last.quickReplies.slice(0, 4)) {
        const b = h("button", { type: "button", text: q });
        b.addEventListener("click", () => this.send(q));
        quick.append(b);
      }
      body.append(quick);
    }
    const input = h("textarea", {
      rows: "1",
      maxlength: "1000",
      "aria-label": this.t("placeholder"),
      placeholder: this.t("placeholder"),
    });
    const file = h("input", {
      type: "file",
      accept: "image/jpeg,image/png,application/pdf",
      class: "sr",
      "aria-label": this.t("attach"),
    });
    const attach = h("button", {
      class: "btn ghost",
      type: "button",
      "aria-label": this.t("attach"),
      text: "+",
    });
    attach.addEventListener("click", () => file.click());
    file.addEventListener("change", () => {
      const f = file.files?.[0];
      if (f) void this.upload(f);
      file.value = "";
    });
    const sendBtn = h("button", {
      class: "btn",
      type: "submit",
      text: this.t("send"),
      disabled: this.busy,
    });
    const form = h("form", { class: "composer" }, attach, file, input, sendBtn);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || this.busy) return;
      input.value = "";
      void this.send(text);
    });
    this.panel.replaceChildren(this.header(), body, form, this.whatsappLink() ?? "");
    body.scrollTop = body.scrollHeight;
    if (!this.busy) input.focus();
    if (this.withTeam) this.startPolling();
    else this.stopPolling();
  }

  private body(): El | null {
    return this.panel.querySelector(".body");
  }

  private showError(error: unknown) {
    this.body()?.append(h("p", { class: "error", role: "alert", text: this.errorText(error) }));
  }

  /** Sends a message and reads the streamed reply (typing, pieces, done). */
  async send(text: string): Promise<void> {
    this.busy = true;
    this.messages.push({
      id: `local-${Date.now()}`,
      role: "CUSTOMER",
      text,
      quickReplies: [],
      media: null,
      createdAt: new Date().toISOString(),
    });
    this.renderChat();
    const typing = h(
      "div",
      { class: "typing", role: "status", "aria-live": "polite" },
      h(
        "span",
        { class: "ee-w-mark", "aria-hidden": "true" },
        h("span", { class: "ee-w-lay ee-w-low" }),
        h("span", { class: "ee-w-lay ee-w-top" }),
      ),
      h("span", { text: this.t("typing") }),
    );
    this.body()?.append(typing);
    try {
      const res = await this.fetchFn(this.url("/messages"), {
        method: "POST",
        credentials: "omit",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          "x-widget-token": this.token ?? "",
        },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const b = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
        throw new WidgetError(b.error?.code ?? "ERROR", res.status);
      }
      let reply: El | null = null;
      let done: { customer: ChatMessage; reply: ChatMessage | null; withTeam: boolean } | null =
        null;
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (reader) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSse(buffer);
        buffer = parsed.rest;
        for (const ev of parsed.events) {
          if (ev.event === "delta") {
            typing.remove();
            if (!reply) {
              reply = h(
                "div",
                { class: "msg ADVISOR" },
                h("span", { class: "who", text: this.t("ai") }),
                h("span"),
              );
              this.body()?.append(reply);
            }
            (reply.lastChild as El).textContent += (JSON.parse(ev.data) as { text: string }).text;
          } else if (ev.event === "done") {
            done = JSON.parse(ev.data);
          } else if (ev.event === "error") {
            throw new WidgetError("ERROR", 500);
          }
        }
      }
      if (done) {
        this.messages.pop();
        this.messages.push(done.customer);
        if (done.reply) this.messages.push(done.reply);
        this.withTeam = done.withTeam;
      }
      this.busy = false;
      this.renderChat();
    } catch (error) {
      this.busy = false;
      this.renderChat();
      this.showError(error);
    }
  }

  async upload(file: File): Promise<void> {
    const okType = ["image/jpeg", "image/png", "application/pdf"].includes(file.type);
    if (!okType || file.size > 5 * 1024 * 1024) {
      this.showError(new WidgetError("UPLOAD_REJECTED", 400));
      return;
    }
    const form = new FormData();
    form.append("file", file, file.name);
    try {
      const m = await this.call<ChatMessage>("/uploads", { method: "POST", body: form });
      this.messages.push(m);
      this.renderChat();
    } catch (error) {
      this.showError(error);
    }
  }

  private startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(async () => {
      const after = this.messages.filter((m) => !m.id.startsWith("local-")).at(-1)?.createdAt;
      try {
        const t = await this.call<{ items: ChatMessage[]; withTeam: boolean }>(
          `/messages${after ? `?after=${encodeURIComponent(after)}` : ""}`,
        );
        const known = new Set(this.messages.map((m) => m.id));
        const fresh = t.items.filter((m) => !known.has(m.id));
        if (fresh.length || t.withTeam !== this.withTeam) {
          this.messages.push(...fresh);
          this.withTeam = t.withTeam;
          if (!this.busy) this.renderChat();
        }
      } catch {
        /* try again next time */
      }
    }, this.options.pollMs ?? 5000);
  }

  private stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private forget() {
    this.token = null;
    this.messages = [];
    this.store?.removeItem(this.storeKey);
  }

  private errorText(error: unknown): string {
    const code = error instanceof WidgetError ? error.code : "ERROR";
    if (code === "RATE_LIMITED") return this.t("rateLimited");
    if (code === "UPLOAD_REJECTED") return this.t("uploadRejected");
    if (code === "VALIDATION_FAILED") return this.t("checkFields");
    if (code === "ADVISOR_OFF") return this.t("offlineIntro");
    return this.t("error");
  }
}

export class WidgetError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

function safeSessionStorage(): WidgetOptions["storage"] {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** Runs when loaded by the script tag. */
function boot() {
  const script = document.currentScript as HTMLScriptElement | null;
  const siteKey = script?.dataset.siteKey;
  const api = script?.dataset.api;
  const locale = script?.dataset.locale;
  if (!siteKey || !api || !/^https?:\/\//.test(api)) return;
  const start = () => void new EigenChatWidget({ siteKey, api, locale }).start();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}

if (typeof document !== "undefined" && document.currentScript) boot();

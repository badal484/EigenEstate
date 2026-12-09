import { formatIndianWords, money } from "@eigen/shared";
import { detectLanguage } from "../guardrails/language.ts";
import {
  type ChatMessage,
  emptyUsage,
  type ModelAdapter,
  type ModelRequest,
  type ModelResponse,
  type TextBlock,
  type ToolResultBlock,
  type ToolUseBlock,
} from "./types.ts";

/**
 * FAKE models: deterministic, free and offline. Tests, CI, evals and local use without an API
 * key run on these (ADR 0023).
 */

export interface ScriptReply {
  text?: string;
  tools?: Array<{ name: string; input: unknown }>;
}
export type ScriptStep = ScriptReply | ((request: ModelRequest) => ScriptReply);

let seq = 0;
function respond(reply: ScriptReply, model: string): ModelResponse {
  const content: Array<TextBlock | ToolUseBlock> = [];
  if (reply.text) content.push({ type: "text", text: reply.text });
  for (const t of reply.tools ?? []) {
    content.push({ type: "tool_use", id: `toolu_fake_${++seq}`, name: t.name, input: t.input });
  }
  const usage = emptyUsage();
  usage.inputTokens = 1;
  usage.outputTokens = 1;
  return {
    content,
    stopReason: reply.tools?.length ? "tool_use" : "end_turn",
    usage,
    model,
  };
}

/** Plays back a fixed script, one step per model call. Records every request for assertions. */
export function createScriptedModel(
  steps: ScriptStep[],
  name = "fake-scripted",
): ModelAdapter & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  let i = 0;
  return {
    name,
    requests,
    async generate(request) {
      requests.push(structuredClone({ ...request, onText: undefined, signal: undefined }));
      const step = steps[Math.min(i, steps.length - 1)] ?? { text: "Thank you." };
      i += 1;
      const reply = typeof step === "function" ? step(request) : step;
      if (reply.text) request.onText?.(reply.text);
      return respond(reply, name);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Rule-based model: enough intelligence for demos, e2e tests and the playground without a key.
// ---------------------------------------------------------------------------------------------

type Style = "en" | "hi" | "hi-latin";

const T: Record<Style, Record<string, string>> = {
  en: {
    greet: "How can I help you today? Tell me the area, home type and budget you have in mind.",
    found: "Here are homes that match:",
    none: "I could not find available homes that match right now. Shall I ask our team to look for options?",
    note: "Prices are indicative, subject to the final cost sheet.",
    slots: "Open site visit times:",
    noSlots: "Visits for this project are arranged by our team. Shall I ask them to call you?",
    booked: "Your site visit is booked for",
    sent: "I have shared the file with you.",
    unsure: "[UNSURE] I do not have confirmed information on that. Shall I ask our team?",
    verify:
      "To share your booking details, please give me your phone number so I can send you a code.",
    codeSent: "I have sent a 6-digit code to your phone. Please type it here.",
    wrongCode: "That code did not match. Please check it and type it again.",
    noPayment: "I do not see an upcoming payment on your booking right now.",
    nextPayment: "Your next payment:",
  },
  hi: {
    greet: "मैं आपकी क्या मदद कर सकती हूँ? कृपया इलाका, घर का प्रकार और बजट बताइए।",
    found: "ये घर आपकी ज़रूरत से मेल खाते हैं:",
    none: "अभी कोई मेल खाता घर उपलब्ध नहीं है। क्या मैं हमारी टीम से विकल्प ढूँढने को कहूँ?",
    note: "कीमतें अनुमानित हैं, अंतिम कॉस्ट शीट के अधीन।",
    slots: "साइट विज़िट के उपलब्ध समय:",
    noSlots: "इस प्रोजेक्ट की विज़िट हमारी टीम तय करती है। क्या मैं उनसे आपको कॉल करने को कहूँ?",
    booked: "आपकी साइट विज़िट बुक हो गई है:",
    sent: "मैंने फ़ाइल आपको भेज दी है।",
    unsure: "[UNSURE] इसकी पक्की जानकारी मेरे पास नहीं है। क्या मैं हमारी टीम से पूछूँ?",
    verify: "बुकिंग की जानकारी के लिए कृपया अपना फ़ोन नंबर बताइए, मैं एक कोड भेजूँगी।",
    codeSent: "मैंने आपके फ़ोन पर 6 अंकों का कोड भेजा है। कृपया उसे यहाँ लिखिए।",
    wrongCode: "यह कोड मेल नहीं खाया। कृपया जाँचकर दोबारा लिखिए।",
    noPayment: "अभी आपकी बुकिंग पर कोई आने वाला भुगतान नहीं दिख रहा है।",
    nextPayment: "आपका अगला भुगतान:",
  },
  "hi-latin": {
    greet: "Main aapki kya madad kar sakti hoon? Area, ghar ka type aur budget bataiye.",
    found: "Ye ghar aapki requirement se match karte hain:",
    none: "Abhi koi matching ghar available nahi hai. Kya main team se options dhoondhne ko kahoon?",
    note: "Prices indicative hain, final cost sheet ke hisaab se.",
    slots: "Site visit ke available time:",
    noSlots:
      "Is project ki visit hamari team fix karti hai. Kya main unse aapko call karne ko kahoon?",
    booked: "Aapki site visit book ho gayi hai:",
    sent: "Maine file aapko bhej di hai.",
    unsure: "[UNSURE] Iski pakki jaankari mere paas nahi hai. Kya main team se poochhoon?",
    verify: "Booking details ke liye apna phone number bataiye, main ek code bhejungi.",
    codeSent: "Maine aapke phone par 6 digit ka code bheja hai. Kripya yahan likhiye.",
    wrongCode: "Ye code match nahi hua. Kripya check karke dobara likhiye.",
    noPayment: "Abhi aapki booking par koi aane wala payment nahi dikh raha.",
    nextPayment: "Aapka agla payment:",
  },
};

const UNIT_LABEL: Record<string, string> = {
  STUDIO: "Studio",
  BHK1: "1 BHK",
  BHK1_5: "1.5 BHK",
  BHK2: "2 BHK",
  BHK2_5: "2.5 BHK",
  BHK3: "3 BHK",
  BHK3_5: "3.5 BHK",
  BHK4: "4 BHK",
  BHK4_5: "4.5 BHK",
  BHK5_PLUS: "5+ BHK",
  VILLA: "Villa",
  PLOT: "Plot",
  SHOP: "Shop",
  OFFICE: "Office",
};

function customerMessageOf(messages: ChatMessage[]): { text: string; index: number } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "user") continue;
    for (const b of m.content) {
      if (b.type === "text") {
        const match = /<customer_message>\s*([\s\S]*?)\s*<\/customer_message>/.exec(b.text);
        if (match) return { text: match[1]!, index: i };
      }
    }
  }
  return { text: "", index: -1 };
}

/** Tool results of the current turn, by tool name (latest wins). */
function resultsSince(messages: ChatMessage[], from: number): Map<string, unknown> {
  const names = new Map<string, string>();
  const out = new Map<string, unknown>();
  for (const m of messages.slice(from + 1)) {
    if (m.role === "assistant") {
      for (const b of m.content) if (b.type === "tool_use") names.set(b.id, b.name);
    } else if (m.role === "user") {
      for (const b of m.content as Array<TextBlock | ToolResultBlock>) {
        if (b.type !== "tool_result") continue;
        try {
          out.set(names.get(b.toolUseId) ?? "?", JSON.parse(b.content));
        } catch {
          out.set(names.get(b.toolUseId) ?? "?", null);
        }
      }
    }
  }
  return out;
}

const has = (text: string, re: RegExp) => re.test(text);
const VISIT = /visit|site\s*visit|slot|dekhn[ae]|dikha|विज़िट|विजिट|देखने/i;
const BOOK = /\bbook\b|first slot|pehla|पहला|बुक/i;
const HOMES =
  /bhk|flat|apartment|home|house|ghar|price|budget|lakh|crore|villa|plot|फ्लैट|घर|कीमत|बजट|लाख|करोड़/i;
const BROCHURE = /brochure|floor\s*plan|pdf|ब्रोशर/i;
const BOOKING = /my booking|next payment|installment|due|meri booking|मेरी बुकिंग|भुगतान/i;
const PAYMENT = /payment|installment|due|kist|भुगतान|किस्त/i;
const GREETING =
  /^(hi|hello|hey|namaste|namaskar|नमस्ते|नमस्कार|good (morning|evening|afternoon))(?=$|[\s!.,])[\s!.,]*$/iu;

function searchInput(text: string) {
  const input: Record<string, unknown> = { limit: 3 };
  const bhk = /(\d(?:\.5)?)\s*bhk/i.exec(text);
  if (bhk) input.unitTypes = [`BHK${bhk[1]!.replace(".5", "_5")}`];
  const budget = /(\d+(?:\.\d+)?)\s*(lakh|lac|l\b|crore|cr\b|लाख|करोड़)/i.exec(text);
  if (budget) {
    const n = Number(budget[1]);
    const crore = /crore|cr|करोड़/i.test(budget[2]!);
    input.budgetMaxRupees = Math.round(n * (crore ? 1e7 : 1e5));
  }
  if (/rent|kiraye|किराए/i.test(text)) input.purpose = "RENT";
  return input;
}

function istLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "YYYY-MM-DD" as "20 Dec 2026" (day first). */
function dayLabel(date: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}

type Match = {
  id: string;
  title: string;
  projectId: string | null;
  priceMinor: string | null;
  unitType: string | null;
  carpetAreaHundredths: number | null;
};

function homesReply(style: Style, results: Match[]): string {
  const t = T[style];
  if (!results.length) return t.none!;
  const lines = results.map((r, i) => {
    const parts = [r.title, r.unitType ? (UNIT_LABEL[r.unitType] ?? r.unitType) : null];
    if (r.carpetAreaHundredths) parts.push(`${Math.round(r.carpetAreaHundredths / 100)} sq ft`);
    if (r.priceMinor)
      parts.push(
        formatIndianWords(money(BigInt(r.priceMinor)), { locale: style === "hi" ? "hi" : "en" }),
      );
    return `${i + 1}. ${parts.filter(Boolean).join(", ")}`;
  });
  return `${t.found}\n${lines.join("\n")}\n${t.note}`;
}

/**
 * A rule-based stand-in for a real model: picks tools by keywords (English, Hindi and Roman
 * Hindi) and writes short replies only from tool results, so its replies always pass the
 * grounding check. It never invents facts.
 */
export function createRuleBasedModel(name = "fake-rules"): ModelAdapter {
  return {
    name,
    async generate(request) {
      const { text, index } = customerMessageOf(request.messages);
      const d = detectLanguage(text);
      const style: Style = d.locale === "hi" ? (d.script === "latin" ? "hi-latin" : "hi") : "en";
      const t = T[style];
      const results = resultsSince(request.messages, index);
      const say = (reply: string) => {
        request.onText?.(reply);
        return respond({ text: reply }, name);
      };
      const call = (tool: string, input: unknown) =>
        respond({ tools: [{ name: tool, input }] }, name);

      if (results.has("handoff_to_human")) return say("");
      if (results.has("send_media")) return say(t.sent!);
      if (results.has("schedule_site_visit")) {
        const v = results.get("schedule_site_visit") as {
          scheduledAt?: string;
          error?: string;
        } | null;
        if (!v?.scheduledAt) return say(t.noSlots!);
        return say(`${t.booked} ${istLabel(v.scheduledAt)}.`);
      }
      if (results.has("get_visit_slots")) {
        const s = results.get("get_visit_slots") as { slots?: Array<{ start: string }> } | null;
        const slots = s?.slots ?? [];
        if (!slots.length) return say(t.noSlots!);
        if (has(text, BOOK)) {
          return call("schedule_site_visit", {
            projectId: (s as { projectId: string }).projectId,
            slotStart: slots[0]!.start,
          });
        }
        return say(
          `${t.slots}\n${slots
            .slice(0, 3)
            .map((x) => `- ${istLabel(x.start)}`)
            .join("\n")}`,
        );
      }
      if (results.has("get_project_details")) {
        const p = results.get("get_project_details") as {
          files?: Array<{ fileId: string }>;
        } | null;
        if (p?.files?.length) return call("send_media", { fileId: p.files[0]!.fileId });
        return say(t.unsure!);
      }
      if (results.has("search_properties")) {
        const r = results.get("search_properties") as { results?: Match[] } | null;
        const list = r?.results ?? [];
        const projectId = list.find((m) => m.projectId)?.projectId;
        if ((has(text, VISIT) || has(text, BOOK)) && projectId) {
          return call("get_visit_slots", { projectId, days: 7 });
        }
        if (has(text, BROCHURE) && projectId) return call("get_project_details", { projectId });
        return say(homesReply(style, list));
      }
      if (results.has("search_knowledge")) {
        const k = results.get("search_knowledge") as {
          passages?: Array<{ content: string }>;
        } | null;
        const top = k?.passages?.[0]?.content;
        return say(top ? top.slice(0, 400) : t.unsure!);
      }
      if (results.has("get_next_payment")) {
        const p = results.get("get_next_payment") as {
          error?: string;
          payments?: Array<{ milestone: string; amountMinor: string; dueDate: string | null }>;
        } | null;
        if (p?.error) return say(t.verify!);
        const next = p?.payments?.[0];
        if (!next) return say(t.noPayment!);
        const amount = formatIndianWords(money(BigInt(next.amountMinor)), {
          locale: style === "hi" ? "hi" : "en",
        });
        const due = next.dueDate ? `, ${dayLabel(next.dueDate)}` : "";
        return say(`${t.nextPayment} ${next.milestone}, ${amount}${due}.`);
      }
      if (results.has("verify_customer")) {
        const v = results.get("verify_customer") as { status?: string } | null;
        if (v?.status === "VERIFIED") return call("get_next_payment", {});
        if (v?.status === "CODE_SENT") return say(t.codeSent!);
        if (v?.status === "WRONG_CODE") return say(t.wrongCode!);
        return say(t.verify!);
      }
      if (results.has("get_my_booking_summary")) {
        const b = results.get("get_my_booking_summary") as {
          error?: string;
          bookings?: Array<{
            reference: string;
            project: string;
            unit: string;
            bookingDate: string;
          }>;
        } | null;
        if (b?.error) return say(t.verify!);
        if (!b?.bookings?.length) return say(t.unsure!);
        return say(
          b.bookings
            .map((x) => `${x.reference}: ${x.project} ${x.unit} (${x.bookingDate})`)
            .join("\n"),
        );
      }

      // No tool results yet in this turn: choose the first step.
      if (!text.trim() || GREETING.test(text.trim())) return say(t.greet!);
      // Web chat verification: a typed code, or a phone number (seen only as a placeholder).
      const code = /^\s*(\d{6})\s*$/.exec(text) ?? /(\[CODE_\d+\])/.exec(text);
      if (code) return call("verify_customer", { code: code[1] });
      const phone = /(\[PHONE_\d+\])/.exec(text);
      if (phone) return call("verify_customer", { phone: phone[1] });
      if (has(text, BOOKING))
        return call(has(text, PAYMENT) ? "get_next_payment" : "get_my_booking_summary", {});
      if (has(text, VISIT) || has(text, BOOK) || has(text, BROCHURE) || has(text, HOMES)) {
        return call("search_properties", searchInput(text));
      }
      return call("search_knowledge", { query: text.slice(0, 300), limit: 3 });
    },
  };
}

/**
 * A rule-based stand-in for the Help assistant's model (CI, evaluations, local runs without
 * keys). It picks a diagnostic tool from the question's words and answers only from the tool's
 * facts, so the grounding check and the scope rules are exercised end to end.
 */
import { detectLanguage } from "../guardrails/language.ts";
import type {
  ChatMessage,
  ModelAdapter,
  ModelResponse,
  TextBlock,
  ToolUseBlock,
} from "../model/types.ts";
import { emptyUsage } from "../model/types.ts";

let seq = 0;
function respond(
  text: string | null,
  tool: { name: string; input: unknown } | null,
  model: string,
): ModelResponse {
  const content: Array<TextBlock | ToolUseBlock> = [];
  if (text) content.push({ type: "text", text });
  if (tool)
    content.push({
      type: "tool_use",
      id: `toolu_support_${++seq}`,
      name: tool.name,
      input: tool.input,
    });
  const usage = emptyUsage();
  usage.inputTokens = 1;
  usage.outputTokens = 1;
  return { content, stopReason: tool ? "tool_use" : "end_turn", usage, model };
}

const RULES: Array<[RegExp, string]> = [
  [/campaign|कैंपेन|अभियान/iu, "why_is_campaign_paused"],
  [/\bcall|कॉल/iu, "call_problem"],
  [/document|pdf|upload|दस्तावेज़|डॉक्यूमेंट/iu, "document_stuck"],
  [/template|quality|टेम्पलेट/iu, "whatsapp_health"],
  [/invoice|wallet|plan|bill|restricted|payment due|चालान|वॉलेट|बिल|प्लान/iu, "billing_status"],
  [/webhook|provider|integration|nightly|प्रोवाइडर/iu, "integration_health"],
  [/message|whatsapp|sms|sent|deliver|संदेश|मैसेज|भेजा/iu, "why_was_message_not_sent"],
];

function lastUserText(messages: ChatMessage[]): { text: string; index: number } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "user") {
      const t = m.content.find((b): b is TextBlock => b.type === "text");
      if (t) return { text: t.text, index: i };
    }
  }
  return { text: "", index: -1 };
}

type Facts = Record<string, unknown>;

function compose(
  tool: string,
  result: {
    found?: boolean;
    allowed?: boolean;
    facts?: Facts;
    articles?: Array<{ title: string; excerpt: string }>;
  },
  hi: boolean,
): string {
  if (result.allowed === false)
    return hi
      ? "आपकी भूमिका यह नहीं देख सकती। आपकी कंपनी का मालिक या एडमिन इसे जाँच सकता है।"
      : "Your role cannot see this. An owner or admin of your company can check it.";
  if (tool === "search_help_articles") {
    const a = result.articles?.[0];
    if (!a)
      return hi ? "मुझे इस बारे में कोई लेख नहीं मिला।" : "I did not find a help article about this.";
    return hi
      ? `यह लेख मदद करेगा: "${a.title}". ${a.excerpt}`
      : `This article explains it: "${a.title}". ${a.excerpt}`;
  }
  if (!result.found)
    return hi
      ? "मुझे आपके खाते में इसकी कोई समस्या नहीं मिली।"
      : "I did not find a problem with this in your account.";
  const f = result.facts ?? {};
  switch (tool) {
    case "why_was_message_not_sent": {
      const reasons = (f.reasons as Array<{ meaning: string; meaningHi: string }>) ?? [];
      const why = reasons.map((r) => (hi ? r.meaningHi : r.meaning)).join(" ");
      return hi
        ? `संदेश भेजा नहीं गया (स्थिति: ${String(f.status)})। कारण: ${why || "प्रोवाइडर ने कोई कारण नहीं बताया।"} ठीक करने के लिए नीचे दिया गया बटन खोलें।`
        : `The message was not sent (status: ${String(f.status)}). Why: ${why || "the provider gave no reason."} Open the button below to fix it.`;
    }
    case "why_is_campaign_paused":
      return hi
        ? `कैंपेन "${String(f.campaign)}" की स्थिति ${String(f.status)} है। कारण: ${String(f.pausedReason ?? "कोई नहीं")}। नीचे दिए बटन से ठीक करें।`
        : `The campaign "${String(f.campaign)}" is ${String(f.status)}. Reason: ${String(f.pausedReason ?? "none")}. Use the button below to fix it.`;
    case "call_problem":
      return hi
        ? `कॉल की स्थिति ${String(f.status)} है। कारण: ${String(f.failureReason ?? "कोई नहीं")}।`
        : `The call ended as ${String(f.status)}. Reason: ${String(f.failureReason ?? "none recorded")}.`;
    case "document_stuck":
      return hi
        ? `दस्तावेज़ "${String(f.fileName)}" की स्थिति ${String(f.status)} है। ${String(f.failureReason ?? "")}`
        : `The document "${String(f.fileName)}" is ${String(f.status)}. ${String(f.meaning ?? "")}`;
    case "whatsapp_health": {
      const rejected = (
        (f.templates as Array<{
          template: string;
          status: string;
          rejectionReason: string | null;
        }>) ?? []
      ).filter((t) => t.status === "REJECTED");
      if (!rejected.length)
        return hi
          ? "आपका WhatsApp कनेक्शन और टेम्पलेट ठीक दिख रहे हैं।"
          : "Your WhatsApp connection and templates look fine.";
      const list = rejected.map((t) => `${t.template} (${t.rejectionReason ?? "-"})`).join(", ");
      return hi
        ? `ये टेम्पलेट अस्वीकार हुए: ${list}. टेम्पलेट पेज पर इन्हें बदलकर फिर से भेजें।`
        : `These templates were rejected: ${list}. Edit them on the Templates page and submit again.`;
    }
    case "billing_status": {
      const unpaid = (f.unpaidInvoices as Array<{ number: string }>) ?? [];
      return hi
        ? `आपका प्लान ${String(f.plan)} है, स्थिति ${String(f.status)}। ${unpaid.length ? `बकाया चालान: ${unpaid.map((u) => u.number).join(", ")}।` : "कोई बकाया चालान नहीं।"}`
        : `Your plan is ${String(f.plan)} and its status is ${String(f.status)}. ${unpaid.length ? `Unpaid invoices: ${unpaid.map((u) => u.number).join(", ")}.` : "No unpaid invoices."}`;
    }
    case "integration_health": {
      const alerts = (f.openAlerts as Array<{ kind: string }>) ?? [];
      return hi
        ? alerts.length
          ? `खुली समस्याएँ: ${alerts.map((a) => a.kind).join(", ")}।`
          : "आपके प्रोवाइडर ठीक चल रहे हैं।"
        : alerts.length
          ? `Open problems: ${alerts.map((a) => a.kind).join(", ")}.`
          : "Your providers are working normally.";
    }
  }
  return hi ? "मुझे पक्का जवाब नहीं मिला।" : "I could not find a sure answer.";
}

export function createFakeSupportModel(name = "fake-support"): ModelAdapter {
  return {
    name,
    async generate(request) {
      const { text, index } = lastUserText(request.messages);
      const hi = detectLanguage(text).locale === "hi";
      // Results after the question: answer from them.
      for (let i = request.messages.length - 1; i > index; i--) {
        const m = request.messages[i]!;
        if (m.role !== "user") continue;
        const r = m.content.find((b) => b.type === "tool_result");
        if (!r || r.type !== "tool_result") continue;
        const call = request.messages[i - 1];
        const tool =
          call?.role === "assistant"
            ? ((call.content.find((b) => b.type === "tool_use") as ToolUseBlock | undefined)
                ?.name ?? "")
            : "";
        return respond(compose(tool, JSON.parse(r.content) as never, hi), null, name);
      }
      const rule = RULES.find(([re]) => re.test(text));
      if (rule) return respond(null, { name: rule[1], input: {} }, name);
      return respond(
        null,
        { name: "search_help_articles", input: { query: text.slice(0, 200) } },
        name,
      );
    },
  };
}

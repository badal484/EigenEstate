import type { ModelAdapter, ModelRequest, ModelResponse } from "@eigen/agent";
import { comparable, type DocumentType } from "@eigen/shared";

/**
 * A deterministic FAKE document model (tests, CI, demos without a model key). It answers the
 * same tool calls as a real model: classification by title keywords (a combined scan is split
 * by the titles on its pages), extraction from "Label: value" lines in English, Hindi and
 * Marathi, and answers from the passages it is given. It can be told to misbehave (invent a
 * quote) to prove the quote rule in code.
 */

const TITLES: Array<[RegExp, DocumentType]> = [
  [/agreement for sale|बिक्री के लिए अनुबंध|विक्री करार|विक्रीचा करारनामा/i, "AGREEMENT_FOR_SALE"],
  [/allotment letter|आवंटन पत्र|वाटप पत्र/i, "ALLOTMENT_LETTER"],
  [/demand letter|मांग पत्र|मागणी पत्र/i, "DEMAND_LETTER"],
  [/sanction letter|ऋण स्वीकृति पत्र|कर्ज मंजुरी पत्र/i, "LOAN_SANCTION_LETTER"],
  [/sale deed|विक्रय विलेख|खरेदीखत/i, "SALE_DEED"],
  [/channel partner agreement|चैनल पार्टनर अनुबंध/i, "CHANNEL_PARTNER_AGREEMENT"],
  [/brokerage mandate/i, "BROKERAGE_MANDATE"],
  [/challan|form 141|form 26qb/i, "TDS_CHALLAN"],
  [/form 16b|form 132|tds certificate/i, "TDS_CERTIFICATE"],
  [/occupancy certificate/i, "OCCUPANCY_CERTIFICATE"],
  [/encumbrance certificate/i, "ENCUMBRANCE_CERTIFICATE"],
  [/rent agreement|leave and licen[cs]e/i, "RENT_AGREEMENT"],
  [/payment receipt|रसीद|पावती/i, "PAYMENT_RECEIPT"],
  [/aadhaar|आधार|government of india/i, "ID_DOCUMENT"],
];

/** Labels for each field key (English, Hindi, Marathi). */
const LABELS: Record<string, RegExp> = {
  buyerName: /^(buyer|allottee|purchaser|borrower|खरीदार|आवंटी|खरेदीदार)( name)?$/i,
  sellerName: /^(seller|promoter|vendor|विक्रेता|प्रमोटर|विक्रेते)( name)?$/i,
  unit: /^(unit|flat|apartment|यूनिट|फ्लैट|सदनिका)( no\.?| number)?$/i,
  carpetArea: /^(carpet area|कारपेट क्षेत्र|चटई क्षेत्र)$/i,
  price: /^(total price|price|agreement value|consideration|कुल कीमत|एकूण किंमत)$/i,
  paymentPlan: /^(instalment|installment|payment plan|किस्त|हप्ता)( \d+)?$/i,
  possessionDate: /^(possession date|date of possession|कब्ज़े की तारीख|कब्जे की तारीख|ताबा दिनांक)$/i,
  gracePeriod: /^(grace period|छूट अवधि|सवलत कालावधी)$/i,
  delayInterestClause: /^(delay interest|interest on delay|विलंब ब्याज|विलंब व्याज)$/i,
  cancellationClause: /^(cancellation|रद्दीकरण)$/i,
  refundClause: /^(refund|धनवापसी|परतावा)$/i,
  agreementDate: /^(agreement date|अनुबंध तिथि|कराराची तारीख)$/i,
  executionDate: /^(execution date|date of execution|निष्पादन तिथि)$/i,
  allotmentDate: /^(allotment date)$/i,
  stage: /^(stage|milestone|चरण)$/i,
  amountDue: /^(amount due|देय राशि)$/i,
  dueDate: /^(due date|देय तिथि)$/i,
  demandDate: /^(demand date|date)$/i,
  lender: /^(lender|bank)$/i,
  sanctionedAmount: /^(sanctioned amount|loan amount)$/i,
  sanctionDate: /^(sanction date)$/i,
  validUntil: /^(valid until|validity|valid till)$/i,
  interestRate: /^(interest rate|rate of interest)$/i,
  consideration: /^(consideration|प्रतिफल)$/i,
  registrationNumber: /^(registration number|registration no\.?|document no\.?)$/i,
  registrationDate: /^(registration date|date of registration)$/i,
  partnerName: /^(channel partner|partner|broker)$/i,
  commissionRate: /^(commission|brokerage|commission rate)$/i,
  commissionSlabs: /^(slabs|commission slabs)$/i,
  commissionBase: /^(commission base|calculated on)$/i,
  payoutTrigger: /^(payout|payable on|payout trigger)$/i,
  paymentTermsDays: /^(payment terms)$/i,
  validFrom: /^(valid from)$/i,
  amount: /^(amount|tds amount|amount paid)$/i,
  receivedOn: /^(received on|date of receipt)$/i,
  receiptNumber: /^(receipt no\.?|receipt number)$/i,
  depositedOn: /^(deposited on|date of deposit)$/i,
  acknowledgementNumber: /^(acknowledgement no\.?|acknowledgement number)$/i,
  issuedOn: /^(issued on|date of issue)$/i,
  certificateNumber: /^(certificate no\.?|certificate number)$/i,
  tenantName: /^(tenant|licensee)$/i,
  landlordName: /^(landlord|licensor|owner)$/i,
  monthlyRent: /^(monthly rent|rent|licence fee)$/i,
  startDate: /^(start date|from)$/i,
  endDate: /^(end date|to|expiry)$/i,
  lockInMonths: /^(lock-in|lock in)$/i,
  noticeDays: /^(notice period|notice)$/i,
  escalationPercent: /^(escalation)$/i,
  renewalClause: /^(renewal)$/i,
  ownerName: /^(owner|name of owner)$/i,
  periodFrom: /^(period from)$/i,
  periodTo: /^(period to)$/i,
  propertyNumber: /^(property no\.?|khata no\.?)$/i,
};

function pagesFrom(request: ModelRequest): Array<{ page: number; text: string }> {
  const msg = request.messages.find((m) => m.role === "user");
  const text =
    msg && msg.role === "user"
      ? msg.content.map((c) => ("text" in c ? c.text : "")).join("\n")
      : "";
  const out: Array<{ page: number; text: string }> = [];
  const re = /--- PAGE (\d+) ---\n([\s\S]*?)(?=\n\n--- PAGE \d+ ---|$)/g;
  for (const m of text.matchAll(re)) out.push({ page: Number(m[1]), text: m[2]! });
  return out;
}

const respond = (name: string, input: unknown, model: string): ModelResponse => ({
  content: [{ type: "tool_use", id: `fake-${name}`, name, input }],
  stopReason: "tool_use",
  usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 },
  model,
});

export interface FakeDocumentModel extends ModelAdapter {
  /** Every request seen (the "only masked text reaches the model" test reads these). */
  requests: ModelRequest[];
  /** Make up quotes that are not on the page (to prove the quote rule). */
  inventQuotes: boolean;
}

export function createFakeDocumentModel(name = "fake-documents"): FakeDocumentModel {
  const m: FakeDocumentModel = {
    name,
    requests: [],
    inventQuotes: false,
    async generate(request) {
      m.requests.push(request);
      const tool = request.tools[0]?.name;
      if (tool === "submit_classification") {
        const pages = pagesFrom(request);
        const typeOf = (text: string) =>
          TITLES.find(([re]) => re.test(text.split("\n").slice(0, 4).join(" ")))?.[1];
        const perPage = pages.map((p) => ({ page: p.page, type: typeOf(p.text) }));
        const first = perPage.find((p) => p.type)?.type ?? "OTHER";
        const parts: Array<{ type: string; fromPage: number; toPage: number }> = [];
        for (const p of perPage) {
          if (p.type && (!parts.length || parts.at(-1)!.type !== p.type))
            parts.push({ type: p.type, fromPage: p.page, toPage: p.page });
          else if (parts.length) parts.at(-1)!.toPage = p.page;
        }
        return respond(
          "submit_classification",
          {
            type: first,
            confidence: first === "OTHER" ? 30 : 92,
            parts: parts.length > 1 ? parts : [],
          },
          name,
        );
      }
      if (tool === "submit_fields") {
        const fields: Array<Record<string, unknown>> = [];
        for (const p of pagesFrom(request)) {
          for (const line of p.text.split("\n")) {
            const at = line.indexOf(":");
            if (at < 1) continue;
            const label = line.slice(0, at).trim();
            const value = line.slice(at + 1).trim();
            if (!value) continue;
            const key = Object.entries(LABELS).find(([, re]) => re.test(label))?.[0];
            if (!key) continue;
            fields.push({
              key,
              value,
              quote: m.inventQuotes ? `${value} (as agreed)` : value,
              page: p.page,
              confidence: /\?/.test(value) ? 40 : 92,
            });
          }
        }
        return respond("submit_fields", { fields }, name);
      }
      if (tool === "submit_answer") {
        const msg = request.messages[0];
        const text =
          msg && msg.role === "user"
            ? msg.content.map((c) => ("text" in c ? c.text : "")).join("\n")
            : "";
        const question = comparable(/Question: ([\s\S]*)$/.exec(text)?.[1] ?? "");
        const passages = [
          ...text.matchAll(
            /\[(\d+)\] \(page \d+\)\n([\s\S]*?)(?=\n\n\[\d+\] \(page|\n\nQuestion:)/g,
          ),
        ];
        // Pick the passage line sharing the most words with the question (or a possession line).
        let best: { n: number; line: string; score: number } | null = null;
        const qWords = new Set(question.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
        const wantsPossession = /possession|kab|कब्ज|ताबा|kabza|kabja/i.test(question);
        for (const p of passages) {
          for (const line of p[2]!.split("\n")) {
            const words = comparable(line).split(/[^\p{L}\p{N}]+/u);
            let score = words.filter((w) => qWords.has(w)).length;
            if (wantsPossession && /possession|कब्ज़े|ताबा/i.test(line)) score += 5;
            if (/\d/.test(line)) score += 0.5;
            if (!best || score > best.score) best = { n: Number(p[1]), line: line.trim(), score };
          }
        }
        if (!best || best.score < 1)
          return respond("submit_answer", { answer: "", found: false, quotes: [] }, name);
        return respond(
          "submit_answer",
          { answer: best.line, found: true, quotes: [{ text: best.line, passage: best.n }] },
          name,
        );
      }
      return {
        content: [{ type: "text", text: "" }],
        stopReason: "end_turn",
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        model: name,
      };
    },
  };
  return m;
}

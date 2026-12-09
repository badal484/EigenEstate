/**
 * Ask: a question answered only from the documents the person can see. Search is hybrid
 * (vectors and full text over MASKED chunks, joined by reciprocal rank). The model must quote;
 * every quote must be found in its passage, and every number, date or amount in the answer must
 * appear in those quotes (grounding check) before the answer is shown. Otherwise: "not found".
 * It is a conversation: earlier turns help read a follow-up question (and its search), but are
 * never a source of facts; the grounding check uses only the new quotes and the new question.
 */
import {
  buildFacts,
  checkGrounding,
  type EmbeddingAdapter,
  forbiddenInReply,
  type ModelAdapter,
  searchDocuments,
} from "@eigen/agent";
import type { TenantTx } from "@eigen/db";
import { quoteOnPage } from "@eigen/shared";
import { askModel, type AskTurn } from "./model.ts";

export interface AskAnswer {
  found: boolean;
  answer: string | null;
  citations: Array<{ documentId: string; fileName: string; page: number; quote: string }>;
  /** Why an answer was held back (for the activity log; never shown as text from the model). */
  withheld?: "NO_QUOTES" | "QUOTE_NOT_IN_PASSAGE" | "NOT_GROUNDED" | "FORBIDDEN";
  model: string | null;
}

export async function askDocuments(
  deps: { model: ModelAdapter; embeddings: EmbeddingAdapter },
  tx: TenantTx,
  input: {
    question: string;
    language: string;
    dealId?: string | null;
    documentId?: string | null;
    /** Earlier turns of the conversation (newest last), to read a follow-up question. */
    history?: AskTurn[];
  },
): Promise<AskAnswer> {
  const history = (input.history ?? []).slice(-6);
  // A follow-up ("and the closing date?") is searched together with the last two questions.
  const searchText = [...history.slice(-2).map((h) => h.question), input.question].join("\n");
  const hits = await searchDocuments(tx, deps.embeddings, searchText, {
    dealId: input.dealId,
    documentId: input.documentId,
    limit: 8,
  });
  if (!hits.length) return { found: false, answer: null, citations: [], model: null };
  const passages = hits.map((h, i) => ({
    n: i + 1,
    documentId: h.documentId,
    page: h.page,
    text: h.content,
  }));
  const res = await askModel(deps.model, input.question, passages, input.language, history);
  const none = (withheld?: AskAnswer["withheld"]): AskAnswer => ({
    found: false,
    answer: null,
    citations: [],
    withheld,
    model: res.model,
  });
  if (!res.found || !res.answer.trim()) return none();
  if (!res.quotes.length) return none("NO_QUOTES");
  const citations: AskAnswer["citations"] = [];
  for (const q of res.quotes) {
    const hit = hits[q.passage - 1];
    if (!hit || !quoteOnPage(q.text, hit.content)) return none("QUOTE_NOT_IN_PASSAGE");
    citations.push({
      documentId: hit.documentId,
      fileName: hit.fileName,
      page: hit.page,
      quote: q.text.trim(),
    });
  }
  // Every figure in the answer must come from the quotes themselves.
  const facts = buildFacts({
    toolResults: [],
    passages: citations.map((c) => c.quote),
    customerText: input.question,
    context: [],
  });
  if (!checkGrounding(res.answer, facts).ok) return none("NOT_GROUNDED");
  if (forbiddenInReply(res.answer).length) return none("FORBIDDEN");
  return { found: true, answer: res.answer.trim(), citations, model: res.model };
}

/**
 * Ask: answers come only with exact quotes from the person's visible documents; a made-up
 * quote or a figure that is not in the quotes is held back ("not found"), never shown.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings, type ModelAdapter } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  askDocuments,
  createFakeDocumentModel,
  type DocumentDeps,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  processDocument,
  receiveDocument,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
let db: Db;
let dir: string;
let deps: DocumentDeps;
let orgId: string;
let docId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-doc-ask-"));
  deps = {
    db,
    encryption: encryptionFromEnv({ MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests" }),
    store: localFileStore(dir),
    scanner: fakeScanner(),
    reader: fakeReader(),
    localOcr: fakeLocalOcr(),
    model: createFakeDocumentModel(),
    embeddings: createFakeEmbeddings(),
    usdToInr: 85,
  };
  const o = await createTestOrganization(db, "Docs ask");
  orgId = o.organization.id;
  const doc = await db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes: new Uint8Array(readFileSync(join(FIXTURES, "01-agreement-for-sale-en.pdf"))),
      fileName: "agreement.pdf",
      source: "UPLOAD",
      uploadedByUserId: o.owner.id,
      context: {},
    }),
  );
  docId = doc.id;
  expect(await processDocument(deps, orgId, docId)).toBe("READY");
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

/** A model that always answers with the given text and quote (passage 1). */
const scripted = (answer: string, quote: string): ModelAdapter => ({
  name: "scripted",
  async generate() {
    return {
      content: [
        {
          type: "tool_use",
          id: "s",
          name: "submit_answer",
          input: { answer, found: true, quotes: [{ text: quote, passage: 1 }] },
        },
      ],
      stopReason: "tool_use",
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      model: "scripted",
    };
  },
});

const ask = (
  model: ModelAdapter,
  question: string,
  history?: Array<{ question: string; answer: string }>,
) =>
  db.withOrg(orgId, (tx) =>
    askDocuments({ model, embeddings: deps.embeddings }, tx, {
      question,
      language: "en",
      documentId: docId,
      history,
    }),
  );

it("answers with an exact quote and its page", async () => {
  const a = await ask(deps.model, "When is possession promised?");
  expect(a.found).toBe(true);
  expect(a.citations[0]).toMatchObject({ documentId: docId });
  expect(a.citations[0]!.page).toBeGreaterThanOrEqual(1);
  expect(a.answer).toMatch(/possession/i);
});

it("a quote that is not in the document is held back", async () => {
  const a = await ask(
    scripted("Possession is on 1 January 2026.", "Possession on 1 January 2026"),
    "When is possession?",
  );
  expect(a).toMatchObject({ found: false, answer: null, withheld: "QUOTE_NOT_IN_PASSAGE" });
});

it("a figure in the answer that is not in the quotes is held back", async () => {
  const hit = await ask(deps.model, "When is possession promised?");
  const quote = hit.citations[0]!.quote;
  const a = await ask(scripted(`${quote} The penalty is ₹9,99,999.`, quote), "Penalty?");
  expect(a).toMatchObject({ found: false, withheld: "NOT_GROUNDED" });
});

it("a follow-up is read with the earlier turns, which are never a source of facts", async () => {
  const first = await ask(deps.model, "When is possession promised?");
  const quote = first.citations[0]!.quote;
  const seen: string[] = [];
  const base = scripted(quote, quote);
  const watching: ModelAdapter = {
    name: "watching",
    async generate(req) {
      for (const m of req.messages) {
        const content = (m as { content?: unknown }).content;
        if (typeof content === "string") seen.push(content);
        else if (Array.isArray(content))
          for (const c of content as Array<{ type: string; text?: string }>)
            if (c.type === "text" && c.text) seen.push(c.text);
      }
      return base.generate(req);
    },
  };
  const history = [{ question: "When is possession promised?", answer: first.answer! }];
  const a = await ask(watching, "and what if it is late?", history);
  expect(a.found).toBe(true);
  expect(seen.join("\n")).toContain("Earlier in this conversation");
  expect(seen.join("\n")).toContain("Q: When is possession promised?");

  // A figure only an earlier answer gave (not in the new quotes) is held back.
  const made = [{ question: "Penalty?", answer: "The penalty is ₹9,99,999." }];
  const b = await ask(scripted(`${quote} The penalty is ₹9,99,999.`, quote), "Repeat it", made);
  expect(b).toMatchObject({ found: false, withheld: "NOT_GROUNDED" });
});

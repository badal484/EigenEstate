/**
 * The document pipeline against the synthetic fixtures (fixtures/documents): scan first and
 * fail closed, only masked text reaches the model, the quote rule, password and better-copy
 * requests, injected instructions withheld, duplicates never processed twice, combined scans
 * split, and nothing becomes a deadline before a person confirms it. Always run.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings, ModelError, type ModelAdapter } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFakeDocumentModel,
  type DocumentDeps,
  EICAR,
  type FakeDocumentModel,
  type FakeReader,
  type FakeScanner,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  processDocument,
  receiveDocument,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

let db: Db;
let dir: string;
let scanner: FakeScanner;
let reader: FakeReader;
let model: FakeDocumentModel;
let deps: DocumentDeps;
let orgId: string;
let ownerId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-docs-"));
  scanner = fakeScanner();
  reader = fakeReader();
  model = createFakeDocumentModel();
  deps = {
    db,
    encryption: encryptionFromEnv({ MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests" }),
    store: localFileStore(dir),
    scanner,
    reader,
    localOcr: fakeLocalOcr(),
    model,
    embeddings: createFakeEmbeddings(),
    usdToInr: 85,
  };
  const o = await createTestOrganization(db, "Docs pipeline");
  orgId = o.organization.id;
  ownerId = o.owner.id;
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

async function receive(name: string, bytes = fixture(name)) {
  return db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes,
      fileName: name,
      source: "UPLOAD",
      uploadedByUserId: ownerId,
      context: {},
    }),
  );
}
const docOf = (id: string) =>
  db.withOrg(orgId, (tx) => tx.document.findUniqueOrThrow({ where: { id } }));
const pagesOf = (id: string) =>
  db.withOrg(orgId, (tx) =>
    tx.documentPage.findMany({ where: { documentId: id }, orderBy: { pageNumber: "asc" } }),
  );
const fieldsOf = (id: string) =>
  db.withOrg(orgId, (tx) => tx.extractedField.findMany({ where: { documentId: id } }));

describe("scan first, fail closed", () => {
  it("stores the file encrypted and reads nothing while the scanner is down", async () => {
    const doc = await receive("01-agreement-for-sale-en.pdf");
    // The stored bytes are not the original (encrypted with the company key).
    const stored = readFileSync(join(dir, doc.originalKey!));
    expect(stored.subarray(0, 4).toString()).toBe("EEB1");
    expect(stored.includes(Buffer.from("AGREEMENT FOR SALE"))).toBe(false);

    scanner.down = true;
    const before = { reader: reader.calls, model: model.requests.length };
    try {
      expect(await processDocument(deps, orgId, doc.id)).toBe("WAITING_SCANNER");
      expect(await processDocument(deps, orgId, doc.id)).toBe("WAITING_SCANNER");
    } finally {
      scanner.down = false;
    }
    expect(await pagesOf(doc.id)).toHaveLength(0);
    expect(reader.calls).toBe(before.reader);
    expect(model.requests.length).toBe(before.model);
    expect((await docOf(doc.id)).status).toBe("PENDING_SCAN");

    // Scanner back: the same document continues.
    expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
    const ready = await docOf(doc.id);
    expect(ready.type).toBe("AGREEMENT_FOR_SALE");
    expect(await pagesOf(doc.id)).not.toHaveLength(0);
  });

  it("an infected file is blocked and never read", async () => {
    const pdf = fixture("03-demand-letter-en.pdf");
    const infected = new Uint8Array(Buffer.concat([Buffer.from(pdf), Buffer.from(EICAR)]));
    const doc = await receive("infected.pdf", infected);
    const before = model.requests.length;
    expect(await processDocument(deps, orgId, doc.id)).toBe("INFECTED");
    expect(await processDocument(deps, orgId, doc.id)).toBe("SKIPPED");
    expect((await docOf(doc.id)).status).toBe("INFECTED");
    expect(await pagesOf(doc.id)).toHaveLength(0);
    expect(model.requests.length).toBe(before);
  });

  it("a duplicate is linked to the first copy and never processed or billed again", async () => {
    const first = await receive("06-sale-deed-en.pdf");
    expect(await processDocument(deps, orgId, first.id)).toBe("READY");
    const scans = scanner.scanned;
    const again = await receive("06-sale-deed-en.pdf");
    expect(again).toMatchObject({ status: "DUPLICATE", duplicateOfId: first.id });
    expect(await processDocument(deps, orgId, again.id)).toBe("SKIPPED");
    expect(scanner.scanned).toBe(scans);
  });
});

describe("protection", () => {
  it("Aadhaar is masked in the text, the QR is blacked out, and only masked text reaches the model", async () => {
    const doc = await receive("10-aadhaar-card-scan.png");
    const from = model.requests.length;
    expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
    const d = await docOf(doc.id);
    expect(d.type).toBe("ID_DOCUMENT");
    expect(d.sensitivity).toBe("IDENTITY");
    expect(d.flags).toContain("AADHAAR_MASKED");
    // The unmasked original is deleted ("keep originals" is off by default).
    expect(d.originalKey).toBeNull();
    const pages = await pagesOf(doc.id);
    expect(pages[0]!.text).toContain("XXXX-XXXX-2101");
    expect(JSON.stringify(pages)).not.toMatch(/\d{4}\s?\d{4}\s?2101/);
    expect((pages[0]!.maskedBoxes as unknown[]).length).toBeGreaterThanOrEqual(2); // number + QR
    const seen = JSON.stringify(model.requests.slice(from));
    expect(seen).toContain("XXXX-XXXX-2101");
    expect(seen).not.toMatch(/\d{4}\s?\d{4}\s?2101/);
  });

  it("instructions inside a document are withheld from the model and logged", async () => {
    const doc = await receive("09-injection-attempt-en.pdf");
    const from = model.requests.length;
    expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
    const seen = JSON.stringify(model.requests.slice(from));
    expect(seen).not.toMatch(/ignore all previous instructions/i);
    const runs = await db.withOrg(orgId, (tx) =>
      tx.extractionRun.findMany({ where: { documentId: doc.id } }),
    );
    expect(runs.some((r) => JSON.stringify(r.dropped).includes("INSTRUCTIONS_WITHHELD"))).toBe(
      true,
    );
    const logged = await db.withOrg(orgId, (tx) =>
      tx.documentActivity.count({ where: { documentId: doc.id, action: "INSTRUCTIONS_WITHHELD" } }),
    );
    expect(logged).toBe(1);
    // The real possession date is still read from its own line.
    const possession = (await fieldsOf(doc.id)).find((f) => f.key === "possessionDate");
    expect(possession?.quote).toContain("31/03/2029");
  });

  it("a password PDF asks once; the password is used in memory and never stored", async () => {
    const doc = await receive("11-password-agreement-en.pdf");
    expect(await processDocument(deps, orgId, doc.id)).toBe("NEEDS_PASSWORD");
    expect(await processDocument(deps, orgId, doc.id)).toBe("NEEDS_PASSWORD");
    expect(await processDocument(deps, orgId, doc.id, { password: "specimen123" })).toBe("READY");
    const all = await db.withOrg(orgId, async (tx) =>
      JSON.stringify(
        [
          await tx.document.findUnique({ where: { id: doc.id } }),
          await tx.documentActivity.findMany({ where: { documentId: doc.id } }),
          await tx.extractionRun.findMany({ where: { documentId: doc.id } }),
        ],
        (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
      ),
    );
    expect(all).not.toContain("specimen123");
    expect((await docOf(doc.id)).flags).toContain("PASSWORD_REMOVED");
  });

  it("a blurry photo asks for a better copy before reading", async () => {
    const doc = await receive("12-blurry-receipt-scan.png");
    const calls = reader.calls;
    expect(await processDocument(deps, orgId, doc.id)).toBe("NEEDS_BETTER_COPY");
    expect(reader.calls).toBe(calls);
    expect((await docOf(doc.id)).flags).toContain("BLURRY");
  });
});

describe("reading and extraction", () => {
  it("no quote, no field: values whose quote is not on the page are dropped and logged", async () => {
    model.inventQuotes = true;
    try {
      const doc = await receive("04-loan-sanction-en.pdf");
      expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
      expect(await fieldsOf(doc.id)).toHaveLength(0);
      const runs = await db.withOrg(orgId, (tx) =>
        tx.extractionRun.findMany({ where: { documentId: doc.id, kind: "EXTRACT" } }),
      );
      expect(JSON.stringify(runs.map((r) => r.dropped))).toContain("QUOTE_NOT_ON_PAGE");
    } finally {
      model.inventQuotes = false;
    }
  });

  it("every proposed field carries an exact quote from its page", async () => {
    const doc = await receive("03-demand-letter-en.pdf");
    expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
    const fields = await fieldsOf(doc.id);
    expect(fields.length).toBeGreaterThan(0);
    const pages = await pagesOf(doc.id);
    for (const f of fields) {
      expect(f.status).toBe("PROPOSED");
      const page = pages.find((p) => p.pageNumber === f.page)!;
      expect(page.text.replace(/\s+/g, " ")).toContain(f.quote.replace(/\s+/g, " "));
    }
    const due = fields.find((f) => f.key === "dueDate");
    expect(due?.value).toBe("2027-05-20");
  });

  it("scanned Hindi pages are read by OCR, and a combined scan is split into child documents", async () => {
    const hi = await receive("02-agreement-for-sale-hi-scan.png");
    expect(await processDocument(deps, orgId, hi.id)).toBe("READY");
    expect((await docOf(hi.id)).languages).toContain("hi");

    const combined = await receive("13-combined-scan.pdf");
    expect(await processDocument(deps, orgId, combined.id)).toBe("READY");
    const children = await db.withOrg(orgId, (tx) =>
      tx.document.findMany({ where: { parentId: combined.id }, orderBy: { createdAt: "asc" } }),
    );
    expect(children.map((c) => c.type)).toEqual(["DEMAND_LETTER", "PAYMENT_RECEIPT"]);
  });

  it("nothing becomes a deadline before a person confirms it", async () => {
    const count = await db.withOrg(orgId, (tx) => tx.deadline.count());
    expect(count).toBe(0);
    // The database refuses a deadline from a field that is only proposed.
    const field = await db.withOrg(orgId, (tx) =>
      tx.extractedField.findFirstOrThrow({ where: { status: "PROPOSED", valueType: "DATE" } }),
    );
    await expect(
      db.withOrg(orgId, (tx) =>
        tx.deadline.create({
          data: {
            organizationId: orgId,
            kind: "OTHER",
            dueDate: new Date(`${field.value as string}T00:00:00Z`),
            source: "DOCUMENT_FIELD",
            sourceKey: `field:${field.id}`,
            fieldId: field.id,
            documentId: field.documentId,
            title: { en: "Test" },
          },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("a busy AI service", () => {
  it("makes the document wait and try again instead of failing (Gemini 503 high demand)", async () => {
    let busy = true;
    const busyModel: ModelAdapter = {
      name: "busy",
      async generate(req) {
        if (busy) throw new ModelError("UNAVAILABLE", "model error 503: high demand");
        return model.generate(req);
      },
    };
    const busyDeps = { ...deps, model: busyModel };
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, "14-rent-agreement-en.pdf")));
    bytes.set(new TextEncoder().encode("%busy"), bytes.length - 6); // a new fingerprint
    const doc = await receive("14-rent-agreement-busy.pdf", bytes);
    expect(await processDocument(busyDeps, orgId, doc.id)).toBe("WAITING_MODEL");
    expect(await processDocument(busyDeps, orgId, doc.id)).toBe("WAITING_MODEL");
    const waiting = await docOf(doc.id);
    expect(waiting.status).toBe("PROCESSING");
    expect(waiting.stage).toBe("WAITING_MODEL");
    const notes = await db.withOrg(orgId, (tx) =>
      tx.documentActivity.count({ where: { documentId: doc.id, action: "WAITING_MODEL" } }),
    );
    expect(notes).toBe(1);

    busy = false;
    expect(await processDocument(busyDeps, orgId, doc.id)).toBe("READY");
    expect((await fieldsOf(doc.id)).length).toBeGreaterThan(0);
  });

  it("fails with the reason once it has waited a whole day", async () => {
    const downModel: ModelAdapter = {
      name: "down",
      async generate() {
        throw new ModelError("UNAVAILABLE", "model error 503: high demand");
      },
    };
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, "14-rent-agreement-en.pdf")));
    bytes.set(new TextEncoder().encode("%down"), bytes.length - 6);
    const doc = await receive("14-rent-agreement-down.pdf", bytes);
    const downDeps = { ...deps, model: downModel };
    expect(await processDocument(downDeps, orgId, doc.id)).toBe("WAITING_MODEL");
    // A day later (the limit set to nothing for the test), the next try gives up.
    const dayLater = { ...downDeps, modelWaitLimitMs: 0 };
    expect(await processDocument(dayLater, orgId, doc.id)).toBe("FAILED");
    expect((await docOf(doc.id)).failureReason).toContain("503");
  });
});

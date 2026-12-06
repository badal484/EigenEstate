/**
 * Review: a confirmed field creates what it feeds, once (registration within 4 months of
 * execution, possession with the grace period); an edit is checked against the field's type;
 * a rejected field feeds nothing; a field is reviewed once.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createFakeDocumentModel,
  type DocumentDeps,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  processDocument,
  receiveDocument,
  reviewField,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
let db: Db;
let dir: string;
let deps: DocumentDeps;
let orgId: string;
let ownerId: string;
let docId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-doc-review-"));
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
  const o = await createTestOrganization(db, "Docs review");
  orgId = o.organization.id;
  ownerId = o.owner.id;
  const doc = await db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes: new Uint8Array(readFileSync(join(FIXTURES, "01-agreement-for-sale-en.pdf"))),
      fileName: "agreement.pdf",
      source: "UPLOAD",
      uploadedByUserId: ownerId,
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

const field = (key: string) =>
  db.withOrg(orgId, (tx) =>
    tx.extractedField.findFirstOrThrow({ where: { documentId: docId, key } }),
  );
const review = (id: string, r: Parameters<typeof reviewField>[4]) =>
  db.withOrg(orgId, (tx) => reviewField(tx, orgId, id, ownerId, r));
const deadlines = () =>
  db.withOrg(orgId, (tx) => tx.deadline.findMany({ where: { documentId: docId } }));

it("confirming the execution date creates one registration deadline, 4 months later", async () => {
  const exec = await field("executionDate");
  expect(exec.value).toBe("2027-01-15");
  await review(exec.id, { action: "ACCEPT" });
  await expect(review(exec.id, { action: "ACCEPT" })).rejects.toThrow("FIELD_ALREADY_REVIEWED");
  const list = await deadlines();
  expect(list.map((d) => [d.kind, d.dueDate?.toISOString().slice(0, 10), d.ruleCode])).toEqual([
    ["REGISTRATION", "2027-05-15", "REGISTRATION_S23_FOUR_MONTHS"],
  ]);
});

it("possession plus the confirmed grace period; an edit must fit the field's type", async () => {
  const possession = await field("possessionDate");
  const grace = await field("gracePeriod");
  await expect(review(grace.id, { action: "EDIT", value: "six" })).rejects.toThrow("INVALID_VALUE");
  await review(possession.id, { action: "ACCEPT" });
  let p = (await deadlines()).find((d) => d.kind === "POSSESSION")!;
  expect(p.dueDate?.toISOString().slice(0, 10)).toBe("2027-12-31");
  // The grace period confirmed later moves the same deadline (no second one).
  await review(grace.id, { action: "EDIT", value: 6, note: "clause 7.2" });
  const all = (await deadlines()).filter((d) => d.kind === "POSSESSION");
  expect(all).toHaveLength(1);
  p = all[0]!;
  expect(p.dueDate?.toISOString().slice(0, 10)).toBe("2028-06-30");
});

it("a rejected field feeds nothing", async () => {
  const agreementDate = await field("agreementDate");
  const before = (await deadlines()).length;
  await review(agreementDate.id, { action: "REJECT", note: "wrong line" });
  expect((await field("agreementDate")).status).toBe("REJECTED");
  expect((await deadlines()).length).toBe(before);
});

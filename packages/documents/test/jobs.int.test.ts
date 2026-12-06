/**
 * The document worker tick: a new upload is picked up at once, claimed by one worker copy only,
 * and a document waiting for the scanner is tried again later, never read before the scan.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  claimDocument,
  createFakeDocumentModel,
  type DocumentDeps,
  type FakeScanner,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  receiveDocument,
  runDocumentTick,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
let db: Db;
let dir: string;
let deps: DocumentDeps;
let scanner: FakeScanner;
let orgId: string;
let ownerId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-doc-jobs-"));
  scanner = fakeScanner();
  deps = {
    db,
    encryption: encryptionFromEnv({ MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests" }),
    store: localFileStore(dir),
    scanner,
    reader: fakeReader(),
    localOcr: fakeLocalOcr(),
    model: createFakeDocumentModel(),
    embeddings: createFakeEmbeddings(),
    usdToInr: 85,
  };
  const o = await createTestOrganization(db, "Docs jobs");
  orgId = o.organization.id;
  ownerId = o.owner.id;
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

const upload = (name: string) =>
  db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes: new Uint8Array(readFileSync(join(FIXTURES, name))),
      fileName: name,
      source: "UPLOAD",
      uploadedByUserId: ownerId,
      context: {},
    }),
  );
const statusOf = async (id: string) =>
  (await db.withOrg(orgId, (tx) => tx.document.findUniqueOrThrow({ where: { id } }))).status;

it("a new upload is processed by the next tick", async () => {
  const doc = await upload("08-tds-challan-en-scan.png");
  await runDocumentTick(deps, 50);
  expect(await statusOf(doc.id)).toBe("READY");
});

it("only one worker copy claims a document", async () => {
  const doc = await upload("07-channel-partner-agreement-en.pdf");
  const claims = await Promise.all([
    claimDocument(db, orgId, doc.id),
    claimDocument(db, orgId, doc.id),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  // Claimed and quiet for less than two minutes: no one else takes it.
  expect(await claimDocument(db, orgId, doc.id)).toBe(false);
});

it("a document waiting for the scanner is left until it can be scanned", async () => {
  const doc = await upload("14-rent-agreement-en.pdf");
  scanner.down = true;
  try {
    await runDocumentTick(deps, 50);
  } finally {
    scanner.down = false;
  }
  expect(await statusOf(doc.id)).toBe("PENDING_SCAN");
  // The next ticks within two minutes do not pick it up again.
  const scans = scanner.scanned;
  await runDocumentTick(deps, 50);
  expect(scanner.scanned).toBe(scans);
});

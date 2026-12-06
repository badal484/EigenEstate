/**
 * The local first pass (ADR 0050). A spy stands in for the Sarvam adapter and keeps every byte
 * it is sent: no unmasked Aadhaar number (in the text it could read or in the pixels where the
 * number was) and no Aadhaar QR code ever reaches it, and identity-looking pages never reach it
 * at all. Always run (company data protection).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { findAadhaar, verhoeffCheckDigit } from "@eigen/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Box,
  createFakeDocumentModel,
  type DocumentDeps,
  embeddedFakeText,
  fakeLocalOcr,
  fakeReader,
  type FakeReader,
  fakeScanner,
  findQrCodes,
  localFileStore,
  localPreMask,
  processDocument,
  receiveDocument,
  renderPdfPages,
  tesseractLanguages,
  tesseractOcr,
} from "../src/index.ts";
import { digitalPdf, qrPng, scanPdf, scanPng } from "../src/fixtures.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

const N11 = "39876501234";
const NUMBER = `${N11}${verhoeffCheckDigit(N11)}`;
const SPACED = `${NUMBER.slice(0, 4)} ${NUMBER.slice(4, 8)} ${NUMBER.slice(8)}`;
const FIRST8 = new RegExp(`${NUMBER.slice(0, 4)}\\s?-?${NUMBER.slice(4, 8)}`);
const hasTesseract = tesseractLanguages().includes("eng");

let db: Db;
let dir: string;
let sarvam: FakeReader;
let deps: DocumentDeps;
let orgId: string;
let ownerId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-premask-"));
  // The spy: what the outside reader would receive (method SARVAM, reads the masked text).
  sarvam = fakeReader({ method: "SARVAM" });
  deps = {
    db,
    encryption: encryptionFromEnv({ MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests" }),
    store: localFileStore(dir),
    scanner: fakeScanner(),
    reader: sarvam,
    localOcr: fakeLocalOcr(),
    model: createFakeDocumentModel(),
    embeddings: createFakeEmbeddings(),
    usdToInr: 85,
  };
  const o = await createTestOrganization(db, "Docs local pass");
  orgId = o.organization.id;
  ownerId = o.owner.id;
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

async function upload(name: string, bytes: Uint8Array, d: DocumentDeps = deps) {
  const doc = await db.withOrg(orgId, (tx) =>
    receiveDocument(d, tx, {
      orgId,
      bytes,
      fileName: name,
      source: "UPLOAD",
      uploadedByUserId: ownerId,
      context: {},
    }),
  );
  return { doc, outcome: await processDocument(d, orgId, doc.id) };
}
const docOf = (id: string) =>
  db.withOrg(orgId, (tx) => tx.document.findUniqueOrThrow({ where: { id } }));
const pagesOf = (id: string) =>
  db.withOrg(orgId, (tx) =>
    tx.documentPage.findMany({ where: { documentId: id }, orderBy: { pageNumber: "asc" } }),
  );
const activityOf = (id: string, action: string) =>
  db.withOrg(orgId, (tx) => tx.documentActivity.findMany({ where: { documentId: id, action } }));

/** Every page image the spy received (PNGs as sent, PDF parts rendered). */
async function imagesSent(from: number): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (const input of sarvam.inputs.slice(from)) {
    if (input.contentType === "image/png") out.push(Buffer.from(input.bytes));
    else out.push(...(await renderPdfPages(input.bytes, undefined, input.pages)));
  }
  return out;
}

/** Nothing the spy got from `from` on holds an Aadhaar number or an Aadhaar QR code. */
async function expectNothingUnmasked(from: number) {
  for (const input of sarvam.inputs.slice(from)) {
    const texts = embeddedFakeText(input.bytes) ?? [];
    for (const t of texts) {
      expect(findAadhaar(t, { identityDocument: true })).toEqual([]);
      expect(t).not.toMatch(FIRST8);
    }
    expect(Buffer.from(input.bytes).toString("latin1")).not.toMatch(FIRST8);
  }
  for (const png of await imagesSent(from)) {
    expect((await findQrCodes(png)).filter((q) => q.aadhaarLike)).toEqual([]);
  }
}

/** Mean brightness inside a box (0 = black). */
async function brightness(png: Buffer, b: Box): Promise<number> {
  const meta = await sharp(png).metadata();
  const W = meta.width!;
  const H = meta.height!;
  const left = Math.floor(b.x1 * W) + 2;
  const top = Math.floor(b.y1 * H) + 2;
  const { data } = await sharp(png)
    .greyscale()
    .extract({
      left,
      top,
      width: Math.max(1, Math.floor((b.x2 - b.x1) * W) - 4),
      height: Math.max(1, Math.floor((b.y2 - b.y1) * H) - 4),
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return data.reduce((s, v) => s + v, 0) / data.length;
}

describe("only masked pages reach the outside reader", () => {
  it("a scanned agreement with the buyer's Aadhaar: the number is blacked out before it is sent", async () => {
    const lines = [
      "AGREEMENT FOR SALE",
      "Buyer: Meera Specimen Shah",
      `Buyer Aadhaar No: ${SPACED}`,
      "Unit No: A-1204, Sunrise Heights",
      "Total Price: Rs. 1,25,00,000",
    ];
    const png = await scanPng([lines]);
    const from = sarvam.inputs.length;
    const { doc, outcome } = await upload("agreement-scan.png", png);
    expect(outcome).toBe("READY");
    // It was sent (not an identity page) ...
    expect(sarvam.inputs.length).toBe(from + 1);
    await expectNothingUnmasked(from);
    // ... and the pixels where the number was are black in what was sent.
    const pm = await localPreMask(fakeLocalOcr(), png, { fakeText: lines.join("\n") });
    expect(pm.boxes).toHaveLength(1);
    const [sent] = await imagesSent(from);
    expect(await brightness(sent!, pm.boxes[0]!)).toBeLessThan(10);
    expect(await brightness(png, pm.boxes[0]!)).toBeGreaterThan(150);
    // Stored text keeps only the last 4 digits; not an identity document.
    const pages = await pagesOf(doc.id);
    expect(pages[0]!.method).toBe("SARVAM");
    expect(pages[0]!.text).toContain(`XXXX-XXXX-${NUMBER.slice(8)}`);
    expect((await docOf(doc.id)).sensitivity).toBe("PERSONAL");
  });

  it("an Aadhaar card is never sent: read on our server, marked IDENTITY, with the reasons", async () => {
    const from = sarvam.inputs.length;
    const { doc, outcome } = await upload("aadhaar.png", fixture("10-aadhaar-card-scan.png"));
    expect(outcome).toBe("READY");
    expect(sarvam.inputs.length).toBe(from);
    const d = await docOf(doc.id);
    expect(d.sensitivity).toBe("IDENTITY");
    const [page] = await pagesOf(doc.id);
    expect(page!.method).toBe("LOCAL_OCR");
    expect(page!.text).toContain("XXXX-XXXX-2101");
    const kept = await activityOf(doc.id, "KEPT_LOCAL");
    expect(kept).toHaveLength(1);
    expect((kept[0]!.detail as { reasons: string[] }).reasons).toEqual(
      expect.arrayContaining(["ID_LAYOUT", "AADHAAR_QR"]),
    );
  });

  it("in a mixed scan only the ordinary page is sent; the Aadhaar page stays here", async () => {
    const pdf = await scanPdf([
      ["DEMAND LETTER", "Unit No: A-1204", "Amount Due: Rs. 25,00,000", "Due Date: 20/08/2027"],
      ["Government of India / भारत सरकार", "Name: Kiran Specimen Patil", `Aadhaar: ${SPACED}`],
    ]);
    const from = sarvam.inputs.length;
    const { doc } = await upload("mixed-scan.pdf", pdf);
    expect(sarvam.inputs.slice(from).map((i) => i.pages)).toEqual([[1]]);
    await expectNothingUnmasked(from);
    const pages = await pagesOf(doc.id);
    expect(pages.map((p) => p.method)).toEqual(["SARVAM", "LOCAL_OCR"]);
    expect((await docOf(doc.id)).sensitivity).toBe("IDENTITY");
  });

  it("an Aadhaar QR code alone keeps the page here", async () => {
    const qr = await qrPng(`${"9".repeat(40)}${NUMBER}${"7".repeat(220)}`);
    const png = await scanPng([["Photo copy", "Self attested"]], { qr });
    const from = sarvam.inputs.length;
    const { doc } = await upload("qr-only.png", png);
    expect(sarvam.inputs.length).toBe(from);
    const kept = await activityOf(doc.id, "KEPT_LOCAL");
    expect((kept[0]!.detail as { reasons: string[] }).reasons).toEqual(["AADHAAR_QR"]);
    expect(((await pagesOf(doc.id))[0]!.maskedBoxes as unknown[]).length).toBe(1);
  });

  it("an Aadhaar-shaped number with no keyword (not sure) keeps the page here", async () => {
    const png = await scanPng([["PAYMENT RECEIPT", `Reference: ${SPACED}`, "Amount: Rs. 10,000"]]);
    const from = sarvam.inputs.length;
    const { doc } = await upload("unsure.png", png);
    expect(sarvam.inputs.length).toBe(from);
    const kept = await activityOf(doc.id, "KEPT_LOCAL");
    expect((kept[0]!.detail as { reasons: string[] }).reasons).toEqual(["UNSURE_NUMBER"]);
    expect((await pagesOf(doc.id))[0]!.text).not.toMatch(FIRST8);
  });

  it("the fixture scans in Hindi, Marathi and English reach the reader only masked", async () => {
    const from = sarvam.inputs.length;
    for (const f of [
      "02-agreement-for-sale-hi-scan.png",
      "05-sale-deed-mr-scan.png",
      "08-tds-challan-en-scan.png",
      "13-combined-scan.pdf",
    ]) {
      await upload(`again-${f}`, fixture(f));
    }
    expect(sarvam.inputs.length).toBeGreaterThan(from);
    await expectNothingUnmasked(from);
  });

  it("a digital PDF is masked from its text layer and never sent out", async () => {
    const pdf = await digitalPdf([["AGREEMENT FOR SALE", `Buyer Aadhaar No: ${SPACED}`]]);
    const from = sarvam.inputs.length;
    const { doc } = await upload("digital-aadhaar.pdf", pdf);
    expect(sarvam.inputs.length).toBe(from);
    const [page] = await pagesOf(doc.id);
    expect(page!.method).toBe("TEXT_LAYER");
    expect(JSON.stringify(page)).not.toMatch(FIRST8);
    expect((page!.maskedBoxes as unknown[]).length).toBe(1);
  });

  it("without the local pass, scans wait and nothing is sent (fail closed)", async () => {
    const from = sarvam.inputs.length;
    const { doc, outcome } = await upload(
      "no-local.png",
      await scanPng([["DEMAND LETTER", "Amount Due: Rs. 5,00,000"]]),
      { ...deps, localOcr: null },
    );
    expect(outcome).toBe("WAITING_READER");
    expect(sarvam.inputs.length).toBe(from);
    expect((await docOf(doc.id)).failureReason).toBe("NO_LOCAL_OCR");
  });
});

describe.skipIf(!hasTesseract)("Tesseract (the real local engine)", () => {
  it("finds the number and the QR on the Aadhaar specimen and marks the page as an ID", async () => {
    const png = fixture("10-aadhaar-card-scan.png");
    const pm = await localPreMask(tesseractOcr(), Buffer.from(png));
    expect(pm.idLike).toBe(true);
    expect(pm.reasons).toEqual(expect.arrayContaining(["ID_LAYOUT", "AADHAAR_QR"]));
    expect(pm.aadhaarCount).toBe(1);
    expect(pm.boxes.length).toBeGreaterThanOrEqual(2);
    expect(pm.text).toContain("XXXX-XXXX-2101");
  });

  it("an ordinary scan with a buyer's Aadhaar: after blacking out, Tesseract reads no number", async () => {
    const { blackout } = await import("../src/image.ts");
    const png = await scanPng([
      ["AGREEMENT FOR SALE", "Buyer: Meera Specimen Shah", `Buyer Aadhaar No: ${SPACED}`],
    ]);
    const ocr = tesseractOcr();
    const pm = await localPreMask(ocr, png);
    expect(pm.idLike).toBe(false);
    expect(pm.aadhaarCount).toBe(1);
    const again = await localPreMask(ocr, await blackout(png, pm.boxes));
    expect(again.text).not.toMatch(FIRST8);
    expect(again.text).toContain("AGREEMENT");
  });
});

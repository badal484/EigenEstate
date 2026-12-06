import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { INDIAN_STATES } from "@eigen/shared";

let cachedLockup: Uint8Array | null | undefined;
function loadBrandLockup(): Uint8Array | null {
  if (cachedLockup !== undefined) return cachedLockup;
  try {
    cachedLockup = readFileSync(
      resolve(process.cwd(), "brand/logos/eigen-estate-lockup-black.png"),
    );
  } catch {
    try {
      cachedLockup = readFileSync(
        resolve(import.meta.dirname, "../../../brand/logos/eigen-estate-lockup-black.png"),
      );
    } catch {
      cachedLockup = null;
    }
  }
  return cachedLockup;
}

/**
 * The GST tax invoice (or credit note) as a PDF: English, with an optional Hindi label line
 * (drawn as an image, so it works with the standard PDF fonts). Amounts are shown as "INR"
 * (the standard fonts have no rupee sign). Fields follow Rule 46 of the CGST Rules (see
 * docs/legal-rules.md); a chartered accountant reviews the layout before launch.
 */
export interface InvoicePdfInput {
  kind: "INVOICE" | "CREDIT_NOTE";
  number: string;
  issueDate: string;
  dueDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  supplier: {
    name: string;
    gstin: string | null;
    stateCode: string;
    address: string | null;
    email?: string | null;
  };
  customer: { name: string; gstin: string | null; stateCode: string; address: string | null };
  placeOfSupply: string;
  b2b: boolean;
  lines: Array<{
    description: string;
    sac: string;
    quantity: number;
    unitMinor: string;
    amountMinor: string;
  }>;
  subtotalMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  totalMinor: bigint;
  gstRateBp: number;
  amountInWords: string;
  creditNoteFor?: string | null;
  paid: boolean;
  hindiLabel?: boolean;
}

const inr = (minor: bigint) => {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const rupees = new Intl.NumberFormat("en-IN").format(abs / 100n);
  return `${neg ? "-" : ""}INR ${rupees}.${String(abs % 100n).padStart(2, "0")}`;
};
const stateName = (code: string) => {
  const s = INDIAN_STATES.find((x) => x.gst === code);
  return s ? `${s.name} (${code})` : code;
};
/** The standard fonts cover Latin-1 only; anything else becomes "?". */
const latin = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

async function hindiImage(doc: PDFDocument, text: string) {
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(520, 44);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#333333";
    ctx.font = "26px sans-serif";
    ctx.fillText(text, 2, 32);
    return await doc.embedPng(await canvas.encode("png"));
  } catch {
    return null;
  }
}

export async function renderInvoicePdf(input: InvoicePdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${input.kind === "INVOICE" ? "Tax invoice" : "Credit note"} ${input.number}`);
  doc.setCreator("Eigen Estate");
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = 48;
  const right = 547;
  let y = 790;
  const text = (p: PDFPage, s: string, x: number, yy: number, size = 10, f: PDFFont = font) =>
    p.drawText(latin(s), { x, y: yy, size, font: f, color: rgb(0.043, 0.043, 0.047) });
  const rightText = (s: string, x: number, yy: number, size = 10, f: PDFFont = font) =>
    text(page, s, x - f.widthOfTextAtSize(latin(s), size), yy, size, f);

  const lockupBytes = loadBrandLockup();
  if (lockupBytes) {
    const lockupImg = await doc.embedPng(lockupBytes);
    const dims = lockupImg.scaleToFit(140, 22);
    page.drawImage(lockupImg, { x: left, y: y - 4, width: dims.width, height: dims.height });
    y -= 30;
  }

  text(page, input.kind === "INVOICE" ? "TAX INVOICE" : "CREDIT NOTE", left, y, 18, bold);
  rightText(input.paid ? "PAID" : "", right, y, 14, bold);
  if (input.hindiLabel) {
    const img = await hindiImage(doc, input.kind === "INVOICE" ? "कर बीजक" : "क्रेडिट नोट");
    if (img) page.drawImage(img, { x: left, y: y - 30, width: 260, height: 22 });
  }
  y -= 44;

  const block = (title: string, p: InvoicePdfInput["supplier"], x: number, top: number) => {
    let yy = top;
    text(page, title, x, yy, 9, bold);
    yy -= 14;
    text(page, p.name, x, yy, 10, bold);
    yy -= 13;
    for (const line of (p.address ?? "").split(/\n|, /).filter(Boolean).slice(0, 4)) {
      text(page, line, x, yy, 9);
      yy -= 12;
    }
    text(page, `State: ${stateName(p.stateCode)}`, x, yy, 9);
    yy -= 12;
    text(page, `GSTIN: ${p.gstin ?? "Unregistered"}`, x, yy, 9);
    return yy;
  };
  const yA = block("From (supplier)", input.supplier, left, y);
  const yB = block("To (recipient)", input.customer, 310, y);
  y = Math.min(yA, yB) - 22;

  const facts: Array<[string, string]> = [
    [input.kind === "INVOICE" ? "Invoice number" : "Credit note number", input.number],
    ["Date", input.issueDate],
    ...(input.kind === "INVOICE" ? ([["Due date", input.dueDate]] as Array<[string, string]>) : []),
    ["Place of supply", stateName(input.placeOfSupply)],
    ["Supply type", input.b2b ? "B2B (registered recipient)" : "B2C (unregistered recipient)"],
    ["Reverse charge", "No"],
    ...(input.periodStart && input.periodEnd
      ? ([["Service period", `${input.periodStart} to ${input.periodEnd}`]] as Array<
          [string, string]
        >)
      : []),
    ...(input.creditNoteFor
      ? ([["Against invoice", input.creditNoteFor]] as Array<[string, string]>)
      : []),
  ];
  for (const [k, v] of facts) {
    text(page, k, left, y, 9, bold);
    text(page, v, left + 120, y, 9);
    y -= 13;
  }
  y -= 10;

  // Lines.
  const cols = { desc: left, sac: 330, qty: 395, rate: 470, amount: right };
  page.drawRectangle({
    x: left - 4,
    y: y - 4,
    width: right - left + 8,
    height: 18,
    color: rgb(0.93, 0.93, 0.93),
  });
  text(page, "Description", cols.desc, y, 9, bold);
  text(page, "SAC", cols.sac, y, 9, bold);
  rightText("Qty", cols.qty + 25, y, 9, bold);
  rightText("Rate", cols.rate + 20, y, 9, bold);
  rightText("Amount", cols.amount, y, 9, bold);
  y -= 18;
  for (const l of input.lines) {
    const words = latin(l.description).split(" ");
    let line = "";
    const rows: string[] = [];
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, 9) > cols.sac - cols.desc - 10) {
        rows.push(line);
        line = w;
      } else line = next;
    }
    rows.push(line);
    text(page, rows[0] ?? "", cols.desc, y, 9);
    text(page, l.sac, cols.sac, y, 9);
    rightText(String(l.quantity), cols.qty + 25, y, 9);
    rightText(inr(BigInt(l.unitMinor)), cols.rate + 20, y, 9);
    rightText(inr(BigInt(l.amountMinor)), cols.amount, y, 9);
    y -= 12;
    for (const extra of rows.slice(1, 4)) {
      text(page, extra, cols.desc, y, 9);
      y -= 12;
    }
    y -= 4;
  }
  page.drawLine({ start: { x: left, y: y + 6 }, end: { x: right, y: y + 6 }, thickness: 0.5 });
  y -= 8;

  const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 1 : 0)}%`;
  const totals: Array<[string, bigint, boolean]> = [["Taxable value", input.subtotalMinor, false]];
  if (
    input.igstMinor > 0n ||
    (input.cgstMinor === 0n &&
      input.sgstMinor === 0n &&
      input.placeOfSupply !== input.supplier.stateCode)
  ) {
    totals.push([`IGST @ ${pct(input.gstRateBp)}`, input.igstMinor, false]);
  } else {
    totals.push([`CGST @ ${pct(input.gstRateBp / 2)}`, input.cgstMinor, false]);
    totals.push([`SGST @ ${pct(input.gstRateBp / 2)}`, input.sgstMinor, false]);
  }
  totals.push(["Total", input.totalMinor, true]);
  for (const [k, v, strong] of totals) {
    rightText(k, 440, y, strong ? 11 : 9, strong ? bold : font);
    rightText(inr(v), right, y, strong ? 11 : 9, strong ? bold : font);
    y -= strong ? 18 : 13;
  }
  y -= 6;
  text(page, "Amount in words:", left, y, 9, bold);
  text(page, input.amountInWords, left + 85, y, 9);
  y -= 30;
  text(page, "This is a computer-generated document.", left, y, 8);
  y -= 11;
  if (input.supplier.email) text(page, `Questions: ${input.supplier.email}`, left, y, 8);
  return doc.save();
}

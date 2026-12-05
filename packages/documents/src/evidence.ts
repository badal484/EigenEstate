/**
 * The evidence pack for a deal: a ZIP with the masked copy of every ready document, and a
 * manifest listing each file's SHA-256, the confirmed fields with their quotes, deadlines and
 * checks. The manifest is signed (HMAC-SHA256 with EVIDENCE_SIGNING_KEY), so any change to a
 * file or to the manifest is found by verifyEvidencePack. Identity documents stay out unless
 * a person with permission asks for them.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { emitEvent, type TenantTx } from "@eigen/db";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { type DocumentDeps, readStoredFile } from "./pipeline.ts";

const SIGN_PREFIX = "eigen-evidence-pack-v1\n";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const sign = (key: string, manifest: Uint8Array) =>
  createHmac("sha256", key).update(SIGN_PREFIX).update(manifest).digest("hex");

export interface EvidenceManifest {
  version: 1;
  organizationId: string;
  dealId: string;
  generatedAt: string;
  generatedByUserId: string;
  files: Array<{ path: string; documentId: string; type: string; sha256: string; bytes: number }>;
  fields: Array<{
    documentId: string;
    key: string;
    value: string;
    quote: string;
    page: number;
    status: string;
  }>;
  deadlines: Array<{
    kind: string;
    dueDate: string | null;
    status: string;
    ruleCode: string | null;
    ruleVersion: number | null;
  }>;
  checks: Array<{ code: string; resolved: boolean }>;
}

export async function buildEvidencePack(
  deps: Pick<DocumentDeps, "db" | "store" | "encryption">,
  tx: TenantTx,
  input: {
    orgId: string;
    dealId: string;
    userId: string;
    signingKey: string;
    includeIdentity?: boolean;
    now?: Date;
  },
): Promise<{ zip: Uint8Array; manifest: EvidenceManifest; manifestSha256: string }> {
  const docs = await tx.document.findMany({
    where: {
      dealId: input.dealId,
      status: "READY",
      ...(input.includeIdentity ? {} : { sensitivity: { not: "IDENTITY" } }),
    },
    orderBy: { createdAt: "asc" },
  });
  const files: Record<string, Uint8Array> = {};
  const manifest: EvidenceManifest = {
    version: 1,
    organizationId: input.orgId,
    dealId: input.dealId,
    generatedAt: (input.now ?? new Date()).toISOString(),
    generatedByUserId: input.userId,
    files: [],
    fields: [],
    deadlines: [],
    checks: [],
  };
  for (const [i, d] of docs.entries()) {
    const key = d.maskedKey ?? d.originalKey;
    if (!key) continue;
    const bytes = new Uint8Array(await readStoredFile(deps, input.orgId, key));
    const ext = d.maskedKey && d.maskedKey !== d.originalKey ? "pdf" : extensionOf(d.fileName);
    const path = `files/${String(i + 1).padStart(2, "0")}-${d.type.toLowerCase()}.${ext}`;
    files[path] = bytes;
    manifest.files.push({
      path,
      documentId: d.id,
      type: d.type,
      sha256: sha256(bytes),
      bytes: bytes.length,
    });
  }
  const fields = await tx.extractedField.findMany({
    where: {
      documentId: { in: manifest.files.map((f) => f.documentId) },
      status: { in: ["CONFIRMED", "EDITED"] },
    },
    orderBy: [{ documentId: "asc" }, { key: "asc" }],
  });
  manifest.fields = fields.map((f) => ({
    documentId: f.documentId,
    key: f.key,
    value: f.displayValue,
    quote: f.quote,
    page: f.page,
    status: f.status,
  }));
  const deadlines = await tx.deadline.findMany({
    where: { dealId: input.dealId },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
  });
  manifest.deadlines = deadlines.map((d) => ({
    kind: d.kind,
    dueDate: d.dueDate ? d.dueDate.toISOString().slice(0, 10) : null,
    status: d.status,
    ruleCode: d.ruleCode,
    ruleVersion: d.ruleVersion,
  }));
  const checks = await tx.documentCheck.findMany({ where: { dealId: input.dealId } });
  manifest.checks = checks.map((c) => ({ code: c.code, resolved: !!c.resolvedAt }));

  const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
  files["manifest.json"] = manifestBytes;
  files["manifest.sig"] = strToU8(sign(input.signingKey, manifestBytes));
  files["README.txt"] = strToU8(
    "Evidence pack. manifest.json lists every file with its SHA-256; manifest.sig is an " +
      "HMAC-SHA256 of the manifest made by the issuing company. Aadhaar numbers are masked. " +
      "Values were confirmed by a person against the quoted text; this pack is not legal advice.\n",
  );
  const zip = zipSync(files, { level: 6, mtime: new Date("2026-01-01T00:00:00Z") });
  const manifestSha256 = sha256(manifestBytes);
  await emitEvent(tx, {
    type: "evidence_pack.created",
    organizationId: input.orgId,
    payload: { dealId: input.dealId, manifestSha256, files: manifest.files.length },
    actor: { type: "USER", userId: input.userId },
    entity: { type: "deal", id: input.dealId },
  });
  return { zip, manifest, manifestSha256 };
}

const extensionOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "bin";

export type EvidenceVerdict =
  | { ok: true; files: number }
  | {
      ok: false;
      reason: "NOT_A_PACK" | "BAD_SIGNATURE" | "FILE_CHANGED" | "FILE_MISSING" | "EXTRA_FILE";
      path?: string;
    };

/** Checks the signature and every file's fingerprint. */
export function verifyEvidencePack(zip: Uint8Array, signingKey: string): EvidenceVerdict {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch {
    return { ok: false, reason: "NOT_A_PACK" };
  }
  const manifestBytes = entries["manifest.json"];
  const sig = entries["manifest.sig"];
  if (!manifestBytes || !sig) return { ok: false, reason: "NOT_A_PACK" };
  const expected = Buffer.from(sign(signingKey, manifestBytes));
  const given = Buffer.from(strFromU8(sig).trim());
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return { ok: false, reason: "BAD_SIGNATURE" };
  const manifest = JSON.parse(strFromU8(manifestBytes)) as EvidenceManifest;
  for (const f of manifest.files) {
    const bytes = entries[f.path];
    if (!bytes) return { ok: false, reason: "FILE_MISSING", path: f.path };
    if (sha256(bytes) !== f.sha256) return { ok: false, reason: "FILE_CHANGED", path: f.path };
  }
  const listed = new Set([
    ...manifest.files.map((f) => f.path),
    "manifest.json",
    "manifest.sig",
    "README.txt",
  ]);
  const extra = Object.keys(entries).find((p) => !listed.has(p) && !p.endsWith("/"));
  if (extra) return { ok: false, reason: "EXTRA_FILE", path: extra };
  return { ok: true, files: manifest.files.length };
}

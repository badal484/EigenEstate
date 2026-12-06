import { type AdvisorConfig, embeddingsFromConfig, modelFromConfig } from "@eigen/agent";
import { type Db, type EncryptionService } from "@eigen/db";
import { createFakeDocumentModel } from "./fake-model.ts";
import { localOcrFromEnv } from "./local-ocr.ts";
import type { DocumentDeps } from "./pipeline.ts";
import { type DocumentReader, fakeReader, sarvamReader } from "./reader.ts";
import { scannerFromEnv } from "./scanner.ts";
import { fileStoreFromEnv } from "./storage.ts";

/** What the API and the worker pass in (from their validated environment). */
export interface DocumentConfig extends AdvisorConfig {
  NODE_ENV: string;
  DOCUMENT_STORAGE: "s3" | "local";
  DOCUMENT_STORAGE_DIR: string;
  DOCUMENT_SCANNER: "clamav" | "fake";
  CLAMAV_HOST: string;
  CLAMAV_PORT: number;
  DOCUMENT_READER: "auto" | "sarvam" | "fake" | "none";
  DOCUMENT_LOCAL_OCR: "auto" | "tesseract" | "fake" | "none";
  TESSERACT_PATH: string;
  SARVAM_API_KEY?: string;
  S3_BUCKET?: string;
  S3_REGION: string;
  S3_ENDPOINT?: string;
  S3_FORCE_PATH_STYLE: boolean;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
}

/**
 * The OCR reader for scanned pages. "auto": Sarvam when a key is set; otherwise FAKE outside
 * production (it reads only the synthetic fixtures) and none in production (scans wait).
 */
export function readerFromEnv(env: DocumentConfig): DocumentReader | null {
  const sarvam = () => (env.SARVAM_API_KEY ? sarvamReader({ apiKey: env.SARVAM_API_KEY }) : null);
  switch (env.DOCUMENT_READER) {
    case "sarvam":
      return sarvam();
    case "fake":
      return env.NODE_ENV === "production" ? null : fakeReader();
    case "none":
      return null;
    default:
      return sarvam() ?? (env.NODE_ENV === "production" ? null : fakeReader());
  }
}

/** Everything the pipeline needs, from the environment. FAKE model without an Anthropic key. */
export function documentDepsFromEnv(
  env: DocumentConfig,
  db: Db,
  encryption: EncryptionService,
  overrides: Partial<DocumentDeps> = {},
): DocumentDeps {
  const realModel =
    env.ADVISOR_MODEL_PROVIDER === "anthropic" ||
    (env.ADVISOR_MODEL_PROVIDER === "auto" && Boolean(env.ANTHROPIC_API_KEY));
  return {
    db,
    encryption,
    store: fileStoreFromEnv(env),
    scanner: scannerFromEnv(env),
    reader: readerFromEnv(env),
    localOcr: localOcrFromEnv(env),
    model: realModel ? modelFromConfig(env) : createFakeDocumentModel(),
    embeddings: embeddingsFromConfig(env),
    usdToInr: env.ADVISOR_USD_INR_RATE,
    ...overrides,
  };
}

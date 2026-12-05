import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { findRepoRoot } from "@eigen/shared/node";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

/**
 * Where encrypted document files live. Only ciphertext is ever written: the company key
 * encrypts the bytes first (EncryptionService.encryptBytes). Production uses S3 (Mumbai); a
 * local folder is for development and tests only (refused in production).
 */
export interface FileStore {
  readonly kind: "s3" | "local";
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}

export function s3FileStore(options: {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}): FileStore {
  const client = new S3Client({
    region: options.region,
    endpoint: options.endpoint,
    forcePathStyle: options.forcePathStyle,
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    maxAttempts: 3,
  });
  return {
    kind: "s3",
    async put(key, bytes) {
      await client.send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: key,
          Body: bytes,
          ContentType: "application/octet-stream",
        }),
      );
    },
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: options.bucket, Key: key }));
      return new Uint8Array(await res.Body!.transformToByteArray());
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: options.bucket, Key: key }));
    },
  };
}

export function localFileStore(dir: string): FileStore {
  const root = resolve(dir);
  const pathFor = (key: string) => {
    const p = resolve(join(root, key));
    if (!p.startsWith(root)) throw new Error("bad storage key");
    return p;
  };
  return {
    kind: "local",
    async put(key, bytes) {
      const p = pathFor(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, bytes);
    },
    async get(key) {
      return new Uint8Array(await readFile(pathFor(key)));
    },
    async remove(key) {
      await rm(pathFor(key), { force: true });
    },
  };
}

/** The store from the environment: S3 when configured for documents, else a local folder. */
export function fileStoreFromEnv(env: {
  NODE_ENV: string;
  DOCUMENT_STORAGE: "s3" | "local";
  DOCUMENT_STORAGE_DIR: string;
  S3_BUCKET?: string;
  S3_REGION: string;
  S3_ENDPOINT?: string;
  S3_FORCE_PATH_STYLE: boolean;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
}): FileStore {
  if (env.DOCUMENT_STORAGE === "s3") {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)
      throw new Error(
        "DOCUMENT_STORAGE=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY",
      );
    return s3FileStore({
      bucket: env.S3_BUCKET,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }
  if (env.NODE_ENV === "production")
    throw new Error("local document storage is not allowed in production");
  // A relative folder is inside the repository, so the API and the worker (started from
  // their own folders) share the same files.
  const dir = isAbsolute(env.DOCUMENT_STORAGE_DIR)
    ? env.DOCUMENT_STORAGE_DIR
    : join(findRepoRoot() ?? process.cwd(), env.DOCUMENT_STORAGE_DIR);
  return localFileStore(dir);
}

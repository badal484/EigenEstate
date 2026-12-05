import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { ApiEnv } from "@eigen/shared";

/** File storage (S3 API). Locally MinIO; later AWS S3 in Mumbai (ap-south-1). */
export interface Storage {
  /** Resolves if the bucket is reachable; rejects otherwise. */
  checkReady(): Promise<void>;
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Null if the file does not exist. */
  getObject(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  /** Removes a file; no error if it is already gone. */
  deleteObject(key: string): Promise<void>;
}

export function createS3Storage(env: ApiEnv): Storage {
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
    maxAttempts: 1,
  });
  const timeout = (ms: number) => ({ abortSignal: AbortSignal.timeout(ms) });
  return {
    async checkReady() {
      await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }), timeout(2_000));
    },
    async putObject(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
        timeout(10_000),
      );
    },
    async deleteObject(key) {
      await client.send(
        new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
        timeout(10_000),
      );
    },
    async getObject(key) {
      try {
        const out = await client.send(
          new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
          timeout(10_000),
        );
        const bytes = await out.Body?.transformToByteArray();
        if (!bytes) return null;
        return {
          body: Buffer.from(bytes),
          contentType: out.ContentType ?? "application/octet-stream",
        };
      } catch (error) {
        if ((error as { name?: string }).name === "NoSuchKey") return null;
        throw error;
      }
    },
  };
}

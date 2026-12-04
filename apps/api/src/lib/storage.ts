import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import type { ApiEnv } from "@eigen/shared";

/** File storage (S3 API). Locally MinIO; later AWS S3 in Mumbai (ap-south-1). */
export interface Storage {
  /** Resolves if the bucket is reachable; rejects otherwise. */
  checkReady(): Promise<void>;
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
  return {
    async checkReady() {
      await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }), {
        abortSignal: AbortSignal.timeout(2_000),
      });
    },
  };
}

import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { ChannelConnection } from "@prisma/client";
import { type EncryptionService, isSealed, type TenantTx } from "@eigen/db";
import type { WorkerEnv } from "@eigen/shared";
import { providerFetch } from "./adapters/types.ts";

/**
 * Stores media customers send on WhatsApp (photos, documents) in file storage and returns the
 * key linked to the message. Without storage settings the provider's media id is kept instead.
 */
export interface MediaStore {
  storeWhatsappMedia(
    tx: TenantTx,
    connection: ChannelConnection,
    mediaId: string,
    mimeType: string,
  ): Promise<{ key: string; type: string }>;
  /** Reads a stored file (knowledge base documents). */
  read(key: string): Promise<Uint8Array>;
  /** Deletes a stored file (call recordings past their retention date). */
  remove(key: string): Promise<void>;
}

const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

export function createMediaStore(env: WorkerEnv, encryption: EncryptionService): MediaStore | null {
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null;
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    maxAttempts: 2,
  });
  return {
    async read(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
      return new Uint8Array(await res.Body!.transformToByteArray());
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    },
    async storeWhatsappMedia(tx, connection, mediaId, mimeType) {
      const key = `orgs/${connection.organizationId}/messages/${randomUUID()}`;
      let body: Buffer;
      if (connection.provider === "META") {
        const sealed = (connection.encryptedSecrets as Record<string, string>).accessToken;
        const token =
          sealed && isSealed(sealed)
            ? await encryption.decrypt(tx, connection.organizationId, sealed)
            : "";
        const auth = { authorization: `Bearer ${token}` };
        // Meta: first the media URL, then the bytes (both need the token).
        const meta = (await (
          await providerFetch(`${env.WHATSAPP_GRAPH_URL}/${mediaId}`, { headers: auth })
        ).json()) as {
          url?: string;
        };
        if (!meta.url) return { key: `provider:${mediaId}`, type: mimeType };
        const res = await providerFetch(meta.url, { headers: auth, timeoutMs: 30_000 });
        body = Buffer.from(await res.arrayBuffer());
      } else {
        // The fake provider has no real file: store a small placeholder.
        body = Buffer.from(`fake media ${mediaId}`);
      }
      if (body.length > MAX_MEDIA_BYTES) return { key: `provider:${mediaId}`, type: mimeType };
      await client.send(
        new PutObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: key,
          Body: body,
          ContentType: mimeType,
        }),
        { abortSignal: AbortSignal.timeout(20_000) },
      );
      return { key, type: mimeType };
    },
  };
}

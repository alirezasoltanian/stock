import { randomUUID } from "node:crypto";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { readStorageEnv } from "@/lib/env";

import { objectKeyFor } from "./keys";

export type StoredFile = { key: string; size: number; contentType: string };

/** Where uploaded files (screenshots, statements) live. Every object is private. */
export interface FileStorage {
  put(input: { workspaceId: string; fileName: string; contentType: string; body: Uint8Array }): Promise<StoredFile>;
  read(key: string): Promise<Uint8Array>;
  signedUrl(key: string, expiresInSeconds?: number): Promise<string>;
  remove(key: string): Promise<void>;
}

function createS3Storage(): FileStorage {
  const env = readStorageEnv();
  const client = new S3Client({
    endpoint: env.endpoint,
    region: env.region,
    forcePathStyle: true,
    credentials: { accessKeyId: env.accessKeyId, secretAccessKey: env.secretAccessKey },
  });

  return {
    async put({ workspaceId, fileName, contentType, body }) {
      const key = objectKeyFor({ workspaceId, fileName, contentType, id: randomUUID() });
      await client.send(
        new PutObjectCommand({ Bucket: env.bucket, Key: key, Body: body, ContentType: contentType }),
      );
      return { key, size: body.byteLength, contentType };
    },
    async read(key) {
      const result = await client.send(new GetObjectCommand({ Bucket: env.bucket, Key: key }));
      if (!result.Body) throw new Error(`Empty object: ${key}`);
      return result.Body.transformToByteArray();
    },
    signedUrl(key, expiresInSeconds = 300) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: env.bucket, Key: key }), {
        expiresIn: expiresInSeconds,
      });
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: env.bucket, Key: key }));
    },
  };
}

let storage: FileStorage | null = null;

export function fileStorage() {
  storage ??= createS3Storage();
  return storage;
}

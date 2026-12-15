import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  MAX_UPLOADS_PER_REQUEST,
  UPLOAD_BUCKETS,
  UPLOAD_CONTENT_TYPES,
  buildStoragePath,
  type UploadContentType,
} from "@pv/shared";
import type { StorageClient } from "../../lib/storage.ts";

export const CreateUploadsSchema = z.object({
  bucket: z.enum(UPLOAD_BUCKETS),
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [UploadContentType, ...UploadContentType[]]),
  count: z.number().int().min(1).max(MAX_UPLOADS_PER_REQUEST).default(1),
});
export type CreateUploadsInput = z.input<typeof CreateUploadsSchema>;

export interface UploadTarget {
  /** Lo que se guarda en la base: `bucket/userId/uuid.ext`. */
  storagePath: string;
  bucket: string;
  /** Ruta dentro del bucket, para `uploadToSignedUrl`. */
  objectPath: string;
  signedUploadUrl: string;
  token: string;
}

/**
 * Firma `count` subidas en el bucket pedido. La ruta la genera el servidor con el id
 * del usuario autenticado: el cliente nunca elige la ruta, así que no puede firmar una ajena.
 */
export async function createUploadTargets(
  storage: StorageClient,
  userId: string,
  rawInput: unknown,
): Promise<UploadTarget[]> {
  const { bucket, contentType, count } = CreateUploadsSchema.parse(rawInput);
  return Promise.all(
    Array.from({ length: count }, async () => {
      const storagePath = buildStoragePath(bucket, userId, randomUUID(), contentType);
      const signed = await storage.createSignedUpload(storagePath);
      return { storagePath, bucket, objectPath: storagePath.slice(bucket.length + 1), ...signed };
    }),
  );
}

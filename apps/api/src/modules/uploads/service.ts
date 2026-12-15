import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  MAX_UPLOADS_PER_REQUEST,
  UPLOAD_BUCKETS,
  UPLOAD_CONTENT_TYPES,
  buildStoragePath,
  thumbPathFor,
  type UploadContentType,
} from "@pv/shared";
import type { StorageClient } from "../../lib/storage.ts";

export const CreateUploadsSchema = z.object({
  bucket: z.enum(UPLOAD_BUCKETS),
  contentType: z.enum(
    Object.keys(UPLOAD_CONTENT_TYPES) as [UploadContentType, ...UploadContentType[]],
  ),
  count: z.number().int().min(1).max(MAX_UPLOADS_PER_REQUEST).default(1),
  /** Firma también la miniatura de cada foto (`{uuid}_t.webp`), para la grilla del inventario. */
  withThumbnails: z.boolean().default(false),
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
  thumb?: { storagePath: string; objectPath: string; signedUploadUrl: string; token: string };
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
  const { bucket, contentType, count, withThumbnails } = CreateUploadsSchema.parse(rawInput);
  const objectPath = (sp: string) => sp.slice(bucket.length + 1);
  return Promise.all(
    Array.from({ length: count }, async (): Promise<UploadTarget> => {
      const storagePath = buildStoragePath(bucket, userId, randomUUID(), contentType);
      const thumbPath = withThumbnails ? thumbPathFor(storagePath) : undefined;
      const [signed, thumbSigned] = await Promise.all([
        storage.createSignedUpload(storagePath),
        thumbPath ? storage.createSignedUpload(thumbPath) : undefined,
      ]);
      return {
        storagePath,
        bucket,
        objectPath: objectPath(storagePath),
        ...signed,
        ...(thumbPath && thumbSigned
          ? { thumb: { storagePath: thumbPath, objectPath: objectPath(thumbPath), ...thumbSigned } }
          : {}),
      };
    }),
  );
}

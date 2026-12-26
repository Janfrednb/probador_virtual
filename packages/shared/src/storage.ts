/**
 * Rutas de Supabase Storage. Toda foto vive en `{bucket}/{userId}/{uuid}.{ext}`:
 * el prefijo del usuario es lo que permite comprobar la propiedad y borrar todo por prefijo.
 */

/** Buckets a los que el cliente puede subir. `tryon` lo escribe solo el servidor (F6). */
export const UPLOAD_BUCKETS = ["body-photos", "garments", "evaluations"] as const;
export type UploadBucket = (typeof UPLOAD_BUCKETS)[number];

export const STORAGE_BUCKETS = [...UPLOAD_BUCKETS, "tryon"] as const;
export type StorageBucket = (typeof STORAGE_BUCKETS)[number];

export const UPLOAD_CONTENT_TYPES = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
} as const;
export type UploadContentType = keyof typeof UPLOAD_CONTENT_TYPES;

/** Máximo de URLs por petición: un lote de prendas es de hasta 20. */
export const MAX_UPLOADS_PER_REQUEST = 20;

/** Fotos por prenda: la principal + hasta 3 más (espalda, detalle). */
export const MAX_GARMENT_PHOTOS = 4;

export interface StoragePath {
  bucket: StorageBucket;
  userId: string;
  /** Ruta del objeto dentro del bucket: `{userId}/{uuid}.{ext}` */
  objectPath: string;
  /** Miniatura de la grilla: `{uuid}_t.webp`, se deriva de la foto con `thumbPathFor`. */
  isThumb: boolean;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const STORAGE_PATH_RE = new RegExp(
  `^(${STORAGE_BUCKETS.join("|")})/(${UUID})/(${UUID})(_t)?\\.(webp|jpg|png)$`,
);

export function buildStoragePath(
  bucket: StorageBucket,
  userId: string,
  fileId: string,
  contentType: UploadContentType,
): string {
  return `${bucket}/${userId}/${fileId}.${UPLOAD_CONTENT_TYPES[contentType]}`;
}

/** Interpreta `bucket/userId/uuid.ext`. Devuelve null si la forma no es exactamente esa. */
export function parseStoragePath(storagePath: string): StoragePath | null {
  const m = STORAGE_PATH_RE.exec(storagePath);
  if (!m) return null;
  if (m[4] && m[5] !== "webp") return null; // las miniaturas siempre son webp
  return {
    bucket: m[1] as StorageBucket,
    userId: m[2]!,
    objectPath: storagePath.slice(m[1]!.length + 1),
    isThumb: m[4] !== undefined,
  };
}

/** Ruta de la miniatura (320 px, webp) de una foto: `.../{uuid}.jpg` → `.../{uuid}_t.webp`. */
export function thumbPathFor(storagePath: string): string {
  const p = parseStoragePath(storagePath);
  if (!p || p.isThumb) throw new Error(`No es una foto original: ${storagePath}`);
  return storagePath.replace(/\.(webp|jpg|png)$/, "_t.webp");
}

/** Lado mayor de la miniatura de la grilla. */
export const THUMB_MAX_PX = 320;

/** true solo si la ruta es válida y pertenece al usuario (y, si se indica, al bucket esperado). */
export function isOwnedStoragePath(
  storagePath: string,
  userId: string,
  bucket?: StorageBucket,
): boolean {
  const p = parseStoragePath(storagePath);
  return (
    p !== null && p.userId === userId.toLowerCase() && (bucket === undefined || p.bucket === bucket)
  );
}

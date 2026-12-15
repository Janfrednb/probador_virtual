import { MAX_UPLOADS_PER_REQUEST, type UploadBucket } from "@pv/shared";
import { api } from "./api.ts";
import { compressPhoto, makeThumbnail } from "./image.ts";
import { supabase } from "./supabase.ts";

interface UploadTarget {
  storagePath: string;
  bucket: UploadBucket;
  objectPath: string;
  token: string;
  thumb?: { objectPath: string; token: string };
}

export type UploadResult =
  { ok: true; file: File; storagePath: string } | { ok: false; file: File; error: Error };

/**
 * Comprime y sube fotos directo a Storage con URLs firmadas por la API.
 * Cada foto se sube por separado: si una falla (red, tamaño), las demás siguen.
 * Devuelve un resultado por archivo, en el mismo orden.
 */
export async function uploadPhotos(
  bucket: UploadBucket,
  files: File[],
  opts: { thumbnails?: boolean } = {},
): Promise<UploadResult[]> {
  const results: UploadResult[] = [];
  for (let i = 0; i < files.length; i += MAX_UPLOADS_PER_REQUEST) {
    results.push(
      ...(await uploadChunk(
        bucket,
        files.slice(i, i + MAX_UPLOADS_PER_REQUEST),
        !!opts.thumbnails,
      )),
    );
  }
  return results;
}

async function uploadChunk(
  bucket: UploadBucket,
  files: File[],
  thumbnails: boolean,
): Promise<UploadResult[]> {
  const compressed = await Promise.allSettled(files.map((f) => compressPhoto(f)));
  const ready = compressed.flatMap((c, i) =>
    c.status === "fulfilled" ? [{ i, blob: c.value }] : [],
  );

  let targets: UploadTarget[] = [];
  let signError: Error | undefined;
  if (ready.length > 0) {
    try {
      ({ uploads: targets } = await api<{ uploads: UploadTarget[] }>("/v1/uploads", {
        method: "POST",
        body: JSON.stringify({
          bucket,
          contentType: "image/webp",
          count: ready.length,
          withThumbnails: thumbnails,
        }),
      }));
    } catch (err) {
      signError = toError(err);
    }
  }

  const uploaded = await Promise.allSettled(
    ready.map(async ({ blob }, k) => {
      const t = targets[k];
      if (!t) throw signError ?? new Error("Sin URL de subida");
      const { error } = await supabase.storage
        .from(t.bucket)
        .uploadToSignedUrl(t.objectPath, t.token, blob, { contentType: "image/webp" });
      if (error) throw error;
      // La miniatura es opcional: si falla, la grilla usa la foto completa.
      if (t.thumb) {
        const thumb = t.thumb;
        await makeThumbnail(blob)
          .then((tb) =>
            supabase.storage
              .from(t.bucket)
              .uploadToSignedUrl(thumb.objectPath, thumb.token, tb, { contentType: "image/webp" }),
          )
          .catch(() => undefined);
      }
      return t.storagePath;
    }),
  );

  return files.map((file, i): UploadResult => {
    const c = compressed[i]!;
    if (c.status === "rejected") return { ok: false, file, error: toError(c.reason) };
    const u = uploaded[ready.findIndex((r) => r.i === i)]!;
    return u.status === "fulfilled"
      ? { ok: true, file, storagePath: u.value }
      : { ok: false, file, error: toError(u.reason) };
  });
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

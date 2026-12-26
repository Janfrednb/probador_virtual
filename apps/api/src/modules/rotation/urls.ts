import type { StorageClient } from "../../lib/storage.ts";
import { withUrls } from "../garments/service.ts";

/** Miniaturas firmadas; si la prenda no tiene miniatura (_t.webp), la foto hace de miniatura. */
export async function withThumbs<T extends { photoPath: string; cutoutPath: string | null }>(
  storage: StorageClient,
  rows: T[],
) {
  return (await withUrls(storage, rows, { full: false })).map(({ photoUrl, ...g }) => ({
    ...g,
    thumbUrl: g.thumbUrl ?? photoUrl,
  }));
}

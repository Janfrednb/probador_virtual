import { SHARE_CACHE } from "../../lib/cacheNames.ts";

/**
 * Recoge lo que llegó por "Compartir" (lo guardó el service worker en un caché temporal) y
 * lo borra. Las imágenes vuelven como File; del texto se toma el primer enlace https.
 */
export async function takeSharedItems(): Promise<{ files: File[]; url: string | null }> {
  if (!("caches" in window)) return { files: [], url: null };
  const cache = await caches.open(SHARE_CACHE);
  const keys = await cache.keys();
  const files: File[] = [];
  let url: string | null = null;
  for (const req of keys) {
    const res = await cache.match(req);
    if (!res) continue;
    if (new URL(req.url).pathname === "/shared/text") {
      url = /https:\/\/\S+/i.exec(await res.text())?.[0] ?? null;
    } else {
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get("X-Name") ?? "") || "compartida.jpg";
      files.push(new File([blob], name, { type: blob.type || "image/jpeg" }));
    }
    await cache.delete(req);
  }
  return { files, url };
}

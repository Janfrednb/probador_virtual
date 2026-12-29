/// <reference lib="webworker" />
/**
 * Service worker (1.15): app instalable que abre sin red.
 * - Precaché del shell (HTML, JS, CSS, íconos) generado por vite-plugin-pwa.
 * - Fotos de PRENDAS en caché: sus rutas son inmutables (uuid), así que la clave es la ruta sin el
 *   `token` de la URL firmada; una URL vencida o nueva sigue encontrando la misma foto.
 * - Las fotos de cuerpo y cara NUNCA se guardan aquí (privacidad; URLs de 10 min).
 * Al cerrar sesión o borrar todo, la página borra estos cachés (lib/offline.ts).
 */
import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { GARMENT_PHOTOS_CACHE, GARMENT_THUMBS_CACHE, SHARE_CACHE } from "./lib/cacheNames.ts";

declare const self: ServiceWorkerGlobalScope;

void self.skipWaiting();
clientsClaim();

/**
 * "Compartir" desde otra app (Pinterest, Instagram, la galería) → Probador (Web Share Target).
 * El sistema hace POST con las imágenes o el enlace; se guardan en un caché temporal y se abre
 * Inspiración, que los sube (con la sesión de la página) y borra el caché.
 */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share-target") return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open(SHARE_CACHE);
        await Promise.all((await cache.keys()).map((k) => cache.delete(k)));
        const files = form
          .getAll("images")
          .filter((f): f is File => f instanceof File && f.type.startsWith("image/"))
          .slice(0, 10);
        await Promise.all(
          files.map((f, i) =>
            cache.put(
              `/shared/file-${i}`,
              new Response(f, {
                headers: { "Content-Type": f.type, "X-Name": encodeURIComponent(f.name) },
              }),
            ),
          ),
        );
        const text = [form.get("url"), form.get("text"), form.get("title")]
          .filter((v): v is string => typeof v === "string")
          .join(" ");
        if (text) await cache.put("/shared/text", new Response(text.slice(0, 4000)));
      } catch {
        // Si algo falla, igual se abre Inspiración (vacía).
      }
      return Response.redirect("/favorites?shared=1", 303);
    })(),
  );
});

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html")));

const GARMENT_URL = /\/storage\/v1\/object\/sign\/garments\/[^/]+\/[^/?]+$/;
const withoutToken = {
  cacheKeyWillBeUsed: async ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    url.search = "";
    return url.href;
  },
};
const DAY = 24 * 60 * 60;

registerRoute(
  ({ url, request }) =>
    request.destination === "image" &&
    GARMENT_URL.test(url.pathname) &&
    url.pathname.endsWith("_t.webp"),
  new CacheFirst({
    cacheName: GARMENT_THUMBS_CACHE,
    plugins: [
      withoutToken,
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 1500, maxAgeSeconds: 60 * DAY, purgeOnQuotaError: true }),
    ],
  }),
);

registerRoute(
  ({ url, request }) =>
    request.destination === "image" &&
    GARMENT_URL.test(url.pathname) &&
    !url.pathname.endsWith("_t.webp"),
  new CacheFirst({
    cacheName: GARMENT_PHOTOS_CACHE,
    plugins: [
      withoutToken,
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 30 * DAY, purgeOnQuotaError: true }),
    ],
  }),
);

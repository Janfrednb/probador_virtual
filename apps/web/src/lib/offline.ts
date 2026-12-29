import { QueryClient } from "@tanstack/react-query";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { PersistQueryClientOptions } from "@tanstack/react-query-persist-client";
import { del, get, set } from "idb-keyval";
import { GARMENT_PHOTOS_CACHE, GARMENT_THUMBS_CACHE, SHARE_CACHE } from "./cacheNames.ts";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const CACHE_KEY = "pv-query-cache";

export const queryClient = new QueryClient({
  // gcTime ≥ maxAge del persister: si no, lo guardado se descarta antes de poder usarlo sin red.
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, gcTime: WEEK } },
});

/**
 * Caché de datos en IndexedDB: el clóset abre sin red (1.15).
 * `writable` se apaga al cerrar sesión: el guardado es diferido (throttle) y si no, una escritura
 * pendiente volvería a dejar los datos en el equipo justo después de borrarlos.
 */
let writable = true;
const persister = createAsyncStoragePersister({
  storage: {
    getItem: (k) => get<string>(k),
    setItem: (k, v) => (writable ? set(k, v) : Promise.resolve()),
    removeItem: (k) => del(k),
  },
  key: CACHE_KEY,
  throttleTime: 1000,
});

/**
 * Qué se guarda: datos del usuario, inventario y perfil. Las fotos de cuerpo NO (privacidad y URLs de 10 min).
 * `buster` es el id del usuario: si entra otra cuenta en el mismo equipo, lo guardado se descarta.
 */
const PERSISTED = new Set(["me", "garments", "garment", "style-profile", "matches", "categories"]);
export function persistOptions(userId: string): Omit<PersistQueryClientOptions, "queryClient"> {
  writable = true;
  return {
    persister,
    maxAge: WEEK,
    buster: userId,
    dehydrateOptions: {
      shouldDehydrateQuery: (q) =>
        q.state.status === "success" && PERSISTED.has(String(q.queryKey[0])),
    },
  };
}

/** Al cerrar sesión o borrar todo: nada del usuario queda en el equipo. */
export async function clearUserData(): Promise<void> {
  writable = false;
  queryClient.clear();
  await Promise.allSettled([
    del(CACHE_KEY),
    ...("caches" in globalThis
      ? [
          caches.delete(GARMENT_THUMBS_CACHE),
          caches.delete(GARMENT_PHOTOS_CACHE),
          caches.delete(SHARE_CACHE),
        ]
      : []),
  ]);
}

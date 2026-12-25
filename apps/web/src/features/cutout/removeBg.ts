import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { supabase } from "../../lib/supabase.ts";
import { GARMENTS_KEY, detailKey, type Garment, type GarmentDetail } from "../closet/garments.ts";
import type { WorkerRequest, WorkerResponse } from "./bgWorker.ts";

/** ¿Este navegador puede recortar? (Worker + OffscreenCanvas: iOS 16.4+, Android moderno). */
export const canRemoveBg = typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (b: Blob) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./bgWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === "progress") p.onProgress?.(m.loaded / m.total);
    else {
      pending.delete(m.id);
      if (m.type === "done") p.resolve(m.blob);
      else p.reject(new Error(m.message));
    }
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "El recorte falló"));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Recorta una imagen en el worker. onProgress: descarga del modelo (0-1), solo la primera vez. */
export function removeBackground(image: Blob, onProgress?: (p: number) => void): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, image } satisfies WorkerRequest);
  });
}

/** Baja la foto de la prenda, la recorta, sube el recorte y lo registra en la API. */
export async function cutoutGarment(
  garmentId: string,
  onProgress?: (p: number) => void,
): Promise<GarmentDetail> {
  const g = await api<GarmentDetail>(`/v1/garments/${garmentId}`);
  if (!g.photoUrl) throw new Error("La prenda no tiene foto");
  try {
    const photo = await fetch(g.photoUrl).then((r) => {
      if (!r.ok) throw new Error(`No se pudo bajar la foto (HTTP ${r.status})`);
      return r.blob();
    });
    const cut = await removeBackground(photo, onProgress);
    const contentType = cut.type === "image/webp" ? "image/webp" : "image/png";
    const { uploads } = await api<{
      uploads: { storagePath: string; bucket: string; objectPath: string; token: string }[];
    }>("/v1/uploads", {
      method: "POST",
      body: JSON.stringify({ bucket: "garments", contentType, count: 1 }),
    });
    const t = uploads[0]!;
    const { error } = await supabase.storage
      .from(t.bucket)
      .uploadToSignedUrl(t.objectPath, t.token, cut, { contentType });
    if (error) throw error;
    return await api<GarmentDetail>(`/v1/garments/${garmentId}/cutout`, {
      method: "POST",
      body: JSON.stringify({ cutoutPath: t.storagePath }),
    });
  } catch (err) {
    // Marca el intento fallido (la prenda sigue con su foto) y deja ver el error.
    await api(`/v1/garments/${garmentId}/cutout`, {
      method: "POST",
      body: JSON.stringify({ failed: true }),
    }).catch(() => undefined);
    throw err;
  }
}

/** Pone el recorte nuevo en el detalle y en la lista guardada (que no se refresca sola). */
export function applyCutout(queryClient: QueryClient, g: GarmentDetail) {
  queryClient.setQueryData(detailKey(g.id), g);
  queryClient.setQueryData<Garment[]>(GARMENTS_KEY, (list) =>
    list?.map((x) =>
      x.id === g.id ? { ...x, cutoutUrl: g.cutoutUrl, cutoutStatus: g.cutoutStatus } : x,
    ),
  );
}

function useSyncGarment() {
  const queryClient = useQueryClient();
  return (g: GarmentDetail) => applyCutout(queryClient, g);
}

export function useCutoutGarment(id: string) {
  const sync = useSyncGarment();
  return useMutation({
    mutationFn: (onProgress?: (p: number) => void) => cutoutGarment(id, onProgress),
    onSuccess: sync,
  });
}

export function useRemoveCutout(id: string) {
  const sync = useSyncGarment();
  return useMutation({
    mutationFn: () => api<GarmentDetail>(`/v1/garments/${id}/cutout`, { method: "DELETE" }),
    onSuccess: sync,
  });
}

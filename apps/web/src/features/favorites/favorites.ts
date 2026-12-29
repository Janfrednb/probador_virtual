import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GarmentCategory } from "@pv/shared";
import { api, ApiError } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";
import type { CardGarment } from "../probador/matches.ts";

export interface FavoriteLook {
  id: string;
  status: "PENDING" | "PROCESSING" | "READY" | "ERROR";
  outfitId: string | null;
  createdAt: string;
  photoUrl: string | null;
  result: {
    calidad_foto: { ok: boolean; problema: string | null };
    es_mia: boolean;
    prendas: { descripcion: string; categoria: GarmentCategory; codigo: string | null }[];
    colores: string[];
    silueta: string;
    estilo: string;
    por_que_funciona: string;
  } | null;
  /** Enlace de donde vino (Pinterest, Instagram...). */
  sourceUrl: string | null;
  recreationStatus: "PENDING" | "PROCESSING" | "READY" | "ERROR" | null;
  recreation: Recreation | null;
}

/** "Algo parecido con mi clóset". */
export interface Recreation {
  outfits: { codes: string[]; similarity: number; why: string; garments: CardGarment[] }[];
  missing: { description: string; category: GarmentCategory }[];
  tip: string;
}

export interface LearnedTastes {
  colores: string[];
  siluetas: string[];
  combinaciones: string[];
  estilo: string;
  ideas: { titulo: string; prendas: string[]; por_que: string }[];
  resumen: string;
  pintas: number;
  editadoPorUsuario: boolean;
  actualizado: string;
}

interface FavoritesView {
  looks: FavoriteLook[];
  tastes: LearnedTastes | null;
  summarizing: boolean;
}

const KEY = ["favorites"] as const;

export function useFavorites() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<FavoritesView>("/v1/favorites"),
    // Mientras la IA trabaja, se refresca solo.
    refetchInterval: (q) => {
      const d = q.state.data;
      const busy =
        d?.summarizing || d?.looks.some((l) => l.status === "PENDING" || l.status === "PROCESSING");
      return busy ? 4000 : false;
    },
  });
}

/** Sube las fotos (las que fallen se reportan) y las manda a analizar. */
export function useAddFavorites() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      const ups = await uploadPhotos("evaluations", files);
      const ok = ups.flatMap((u) => (u.ok ? [u.storagePath] : []));
      if (ok.length === 0)
        throw new ApiError(0, "upload", "No se pudo subir ninguna foto. Revisa tu conexión.");
      await api("/v1/favorites", { method: "POST", body: JSON.stringify({ photoPaths: ok }) });
      return { added: ok.length, failed: ups.length - ok.length };
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useEditTastes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (resumen: string) =>
      api<{ tastes: LearnedTastes }>("/v1/favorites/tastes", {
        method: "PATCH",
        body: JSON.stringify({ resumen }),
      }),
    onSuccess: ({ tastes }) =>
      queryClient.setQueryData<FavoritesView>(KEY, (v) => (v ? { ...v, tastes } : v)),
  });
}

export function useDeleteFavorite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/favorites/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) =>
      queryClient.setQueryData<FavoritesView>(KEY, (v) =>
        v ? { ...v, looks: v.looks.filter((l) => l.id !== id) } : v,
      ),
  });
}

/** Una imagen desde un enlace (Pinterest, una tienda, un blog). */
export function useAddFromUrl() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (url: string) =>
      api<{ added: number; id: string }>("/v1/favorites/from-url", {
        method: "POST",
        body: JSON.stringify({ url }),
      }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** La IA arma algo parecido con el clóset (≈ 10-20 s). */
export function useRecreate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/favorites/${id}/recreate`, { method: "POST" }),
    onMutate: (id) =>
      queryClient.setQueryData<FavoritesView>(KEY, (v) =>
        v
          ? {
              ...v,
              looks: v.looks.map((l) =>
                l.id === id ? { ...l, recreationStatus: "PROCESSING" as const } : l,
              ),
            }
          : v,
      ),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSaveRecreation() {
  return useMutation({
    mutationFn: ({ id, index }: { id: string; index: number }) =>
      api<{ ok: boolean; outfitId: string }>(`/v1/favorites/${id}/recreate/${index}/save`, {
        method: "POST",
      }),
  });
}

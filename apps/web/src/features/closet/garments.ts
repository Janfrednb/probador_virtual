import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type GarmentCategory,
  type GarmentFit,
  type GarmentStatus,
  type SETTABLE_STATUSES,
} from "@pv/shared";

type SettableStatus = (typeof SETTABLE_STATUSES)[number];
import { api } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";

export interface Garment {
  id: string;
  code: string | null;
  /** Nombre o descripción que puso la persona. */
  name: string | null;
  category: GarmentCategory | null;
  /** Categoría propia ("Buzos tejidos"), si la tiene. */
  customCategoryId: string | null;
  status: GarmentStatus;
  /** Etiquetado con IA (2.4). */
  tagStatus: TagStatus;
  subcategory: string | null;
  primaryColor: string | null;
  fit: GarmentFit | null;
  brand: string | null;
  size: string | null;
  createdAt: string;
  photoUrl: string | null;
  thumbUrl: string | null;
  cutoutUrl: string | null;
  /** Fotos extra (espalda, detalle); la principal es photoUrl/thumbUrl. */
  extraPhotoPaths: string[];
  /** Recorte sin fondo (2.6): PENDING sin intentar, READY hecho, ERROR falló o se quitó. */
  cutoutStatus: TagStatus;
}

export type TagStatus = "PENDING" | "PROCESSING" | "READY" | "ERROR";

export interface GarmentDetail extends Garment {
  /** Fase 4: análisis de prenda olvidada y anuncio para vender. */
  analysis: import("../rotation/rotation.ts").Analysis | null;
  analysisStatus: import("../rotation/rotation.ts").AnalysisStatus;
  marketplaceText: string | null;
  colorHex: string | null;
  pattern: string | null;
  fabric: string | null;
  formality: number | null;
  seasons: string[];
  usageNotes: string | null;
  /** Detalles de diseño que vio la IA en todas las fotos ("espalda descubierta"). */
  designDetails: string | null;
  extraPhotos: { path: string; url: string | null; thumbUrl: string | null }[];
  priceCop: number | null;
  purchasedAt: string | null;
  notes: string | null;
  statusChangedAt: string | null;
  lastWornAt: string | null;
  wearCount: number;
  tagsSource: "NONE" | "AI" | "MANUAL";
}

export interface GarmentPatch {
  name?: string | null;
  brand?: string | null;
  size?: string | null;
  priceCop?: number | null;
  /** YYYY-MM-DD */
  purchasedAt?: string | null;
  notes?: string | null;
  subcategory?: string | null;
  primaryColor?: string | null;
  fit?: GarmentFit | null;
  /** Cambiar de tipo: recibe código nuevo. */
  category?: GarmentCategory;
  customCategoryId?: string | null;
}

export type CreateGarmentResult =
  | { ok: true; created: boolean; garment: Omit<Garment, "photoUrl" | "thumbUrl" | "cutoutUrl"> }
  | { ok: false; error: { code: string; message: string } };

export const GARMENTS_KEY = ["garments"] as const;
export const ARCHIVED_KEY = ["garments", "archived"] as const;
export const detailKey = (id: string) => ["garment", id] as const;

/**
 * Hasta cuándo consultar seguido la lista mientras la IA etiqueta: se alarga al agregar
 * prendas o al pedir "etiquetar". Una prenda PENDING no dice si ya está en la cola.
 */
let pollTagsUntil = 0;
export const watchTagging = () => {
  pollTagsUntil = Date.now() + 3 * 60_000;
};

export function useGarments() {
  return useQuery({
    queryKey: GARMENTS_KEY,
    queryFn: async () => (await api<{ garments: Garment[] }>("/v1/garments")).garments,
    staleTime: 10 * 60_000,
    // Cada 4 s mientras se etiqueta; si no, antes de que venzan las URLs firmadas (1 h).
    refetchInterval: (q) =>
      q.state.data?.some((g) => g.tagStatus === "PROCESSING") || Date.now() < pollTagsUntil
        ? 4000
        : 45 * 60_000,
  });
}

export interface ReviewItem extends Garment {
  /** Categoría que cree la IA (null si no pudo decidir). */
  suggestedCategory: GarmentCategory | null;
  confidence: number | null;
  photoProblems: string[];
}

export const REVIEW_KEY = ["garments", "review"] as const;

/** Prendas por confirmar categoría (2.5). */
export function useReview() {
  return useQuery({
    queryKey: REVIEW_KEY,
    queryFn: async () => (await api<{ garments: ReviewItem[] }>("/v1/garments/review")).garments,
    staleTime: 30_000,
  });
}

/** Confirma la categoría: la prenda pasa a activa y recibe su código. */
export function useConfirmGarments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      items: { id: string; category: GarmentCategory; customCategoryId?: string | null }[],
    ) =>
      api<{ results: { id: string; ok: boolean; code: string | null }[] }>("/v1/garments/confirm", {
        method: "POST",
        body: JSON.stringify({ items }),
      }),
    onSuccess: (_r, items) => {
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY }); // incluye REVIEW_KEY
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
      for (const { id } of items) void queryClient.invalidateQueries({ queryKey: detailKey(id) });
    },
  });
}

/** Encola el etiquetado de las prendas que no lo tienen (2.4). */
export function useTagPending() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ queued: number }>("/v1/garments/tag-pending", { method: "POST" }),
    onSuccess: () => {
      watchTagging();
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
}

/** Vendidas y regaladas (1.13). */
export function useArchivedGarments() {
  return useQuery({
    queryKey: ARCHIVED_KEY,
    queryFn: async () => (await api<{ garments: Garment[] }>("/v1/garments?archived=1")).garments,
    staleTime: 10 * 60_000,
  });
}

export function useSetGarmentStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: SettableStatus) =>
      api<GarmentDetail>(`/v1/garments/${id}/status`, {
        method: "POST",
        body: JSON.stringify({ status }),
      }),
    onSuccess: (g) => {
      queryClient.setQueryData(detailKey(id), g);
      // Puede entrar o salir del inventario activo: se recargan las dos listas.
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
}

export function useGarment(id: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => api<GarmentDetail>(`/v1/garments/${id}`),
    staleTime: 10 * 60_000,
    // Mientras carga el detalle se muestra lo que ya trae el listado.
    placeholderData: () => {
      const g = queryClient.getQueryData<Garment[]>(GARMENTS_KEY)?.find((x) => x.id === id);
      return g
        ? {
            ...g,
            priceCop: null,
            purchasedAt: null,
            notes: null,
            statusChangedAt: null,
            lastWornAt: null,
            wearCount: 0,
            tagsSource: "NONE" as const,
            colorHex: null,
            pattern: null,
            fabric: null,
            formality: null,
            seasons: [],
            usageNotes: null,
            designDetails: null,
            extraPhotos: [],
            analysis: null,
            analysisStatus: null,
            marketplaceText: null,
          }
        : undefined;
    },
    // Mientras la IA (re)etiqueta, el detalle se refresca solo.
    // Lo mismo mientras analiza por qué no se usa (Fase 4).
    refetchInterval: (q) =>
      q.state.data?.tagStatus === "PENDING" ||
      q.state.data?.tagStatus === "PROCESSING" ||
      q.state.data?.analysisStatus === "PENDING" ||
      q.state.data?.analysisStatus === "PROCESSING"
        ? 4000
        : false,
  });
}

export function useUpdateGarment(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: GarmentPatch) =>
      api<GarmentDetail>(`/v1/garments/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: (g) => {
      queryClient.setQueryData(detailKey(id), g);
      queryClient.setQueryData<Garment[]>(GARMENTS_KEY, (list) =>
        list?.map((x) => (x.id === id ? { ...x, ...g } : x)),
      );
      // Los conteos de "Mis categorías" cambian si la prenda se movió.
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
}

type PhotoAction = { action: "add"; file: File } | { action: "remove" | "main"; photoPath: string };

/** Agregar (sube la foto), quitar o volver principal una foto de la prenda. */
export function useGarmentPhotos(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (a: PhotoAction) => {
      let photoPath: string;
      if (a.action === "add") {
        const [up] = await uploadPhotos("garments", [a.file], { thumbnails: true });
        if (!up?.ok) throw new Error("No se pudo subir la foto. Revisa tu conexión.");
        photoPath = up.storagePath;
      } else photoPath = a.photoPath;
      const path = a.action === "add" ? "photos" : `photos/${a.action}`;
      return api<GarmentDetail>(`/v1/garments/${id}/${path}`, {
        method: "POST",
        body: JSON.stringify({ photoPath }),
      });
    },
    onSuccess: (g) => {
      queryClient.setQueryData(detailKey(id), g);
      queryClient.setQueryData<Garment[]>(GARMENTS_KEY, (list) =>
        list?.map((x) =>
          x.id === id
            ? {
                ...x,
                thumbUrl: g.thumbUrl ?? x.thumbUrl,
                extraPhotoPaths: g.extraPhotoPaths,
                tagStatus: g.tagStatus,
                cutoutUrl: g.cutoutUrl,
                cutoutStatus: g.cutoutStatus,
              }
            : x,
        ),
      );
      // La IA vuelve a etiquetar con las fotos nuevas: el listado se refresca mientras tanto.
      watchTagging();
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
}

/** Borra prendas para siempre (duplicadas, errores). Las pintas que las usaban también se van. */
export function useDeleteGarments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) =>
      api<{ deleted: string[]; codes: string[]; outfitsRemoved: number }>("/v1/garments/delete", {
        method: "POST",
        body: JSON.stringify({ ids }),
      }),
    onSuccess: ({ deleted }) => {
      const gone = new Set(deleted);
      queryClient.setQueryData<Garment[]>(GARMENTS_KEY, (list) =>
        list?.filter((g) => !gone.has(g.id)),
      );
      for (const id of deleted) queryClient.removeQueries({ queryKey: detailKey(id) });
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      void queryClient.invalidateQueries({ queryKey: ["shopping"] });
    },
  });
}

/** Coincidencias por nombre (sin tildes ni mayúsculas), para la búsqueda del clóset. */
export function searchByName<T extends { name: string | null }>(
  items: readonly T[],
  raw: string,
): T[] {
  const n = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  const q = n(raw.trim());
  if (q.length < 2) return [];
  return items.filter((g) => g.name && n(g.name).includes(q));
}

export function createGarments(
  items: {
    photoPath: string;
    category: GarmentCategory;
    customCategoryId?: string;
    code?: string;
    name?: string;
    extraPhotoPaths?: string[];
  }[],
) {
  watchTagging(); // las prendas nuevas entran a la cola de etiquetado
  return api<{ results: CreateGarmentResult[] }>("/v1/garments", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

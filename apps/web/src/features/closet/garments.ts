import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type GarmentCategory,
  type GarmentFit,
  type GarmentStatus,
  type SETTABLE_STATUSES,
} from "@pv/shared";

type SettableStatus = (typeof SETTABLE_STATUSES)[number];
import { api } from "../../lib/api.ts";

export interface Garment {
  id: string;
  code: string | null;
  category: GarmentCategory | null;
  status: GarmentStatus;
  subcategory: string | null;
  primaryColor: string | null;
  fit: GarmentFit | null;
  brand: string | null;
  size: string | null;
  createdAt: string;
  photoUrl: string | null;
  thumbUrl: string | null;
  cutoutUrl: string | null;
}

export interface GarmentDetail extends Garment {
  priceCop: number | null;
  purchasedAt: string | null;
  notes: string | null;
  statusChangedAt: string | null;
  lastWornAt: string | null;
  wearCount: number;
  tagsSource: "NONE" | "AI" | "MANUAL";
}

export interface GarmentPatch {
  brand?: string | null;
  size?: string | null;
  priceCop?: number | null;
  /** YYYY-MM-DD */
  purchasedAt?: string | null;
  notes?: string | null;
  subcategory?: string | null;
  primaryColor?: string | null;
  fit?: GarmentFit | null;
}

export type CreateGarmentResult =
  | { ok: true; created: boolean; garment: Omit<Garment, "photoUrl" | "thumbUrl" | "cutoutUrl"> }
  | { ok: false; error: { code: string; message: string } };

export const GARMENTS_KEY = ["garments"] as const;
export const ARCHIVED_KEY = ["garments", "archived"] as const;
const detailKey = (id: string) => ["garment", id] as const;

export function useGarments() {
  return useQuery({
    queryKey: GARMENTS_KEY,
    queryFn: async () => (await api<{ garments: Garment[] }>("/v1/garments")).garments,
    // Las URLs firmadas duran 1 h: se refrescan antes de que venzan.
    staleTime: 10 * 60_000,
    refetchInterval: 45 * 60_000,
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
          }
        : undefined;
    },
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
    },
  });
}

export function createGarments(
  items: { photoPath: string; category: GarmentCategory; code?: string }[],
) {
  return api<{ results: CreateGarmentResult[] }>("/v1/garments", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

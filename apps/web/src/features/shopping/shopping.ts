import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GarmentCategory } from "@pv/shared";
import { api, ApiError } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";

export interface ShoppingIdea {
  id: string;
  description: string;
  category: GarmentCategory;
  subcategory: string | null;
  color: string | null;
  priceMinCop: number | null;
  priceMaxCop: number | null;
  stores: string[];
  why: string | null;
  source: "AI" | "FILTER";
  status: "SUGGESTED" | "PLANNED" | "BOUGHT" | "DISCARDED";
  boughtAt: string | null;
  pricePaidCop: number | null;
  impact: {
    newOutfits: number;
    improves: number;
    combinesCount: number;
    combinesWith: Partial<Record<GarmentCategory, string[]>>;
  } | null;
}

export interface ShoppingView {
  budgetCop: number;
  spentThisMonthCop: number;
  months: {
    month: string;
    totalCop: number;
    availableCop: number;
    items: (ShoppingIdea & { capCop: number | null })[];
  }[];
  apart: (ShoppingIdea & { reason: "over_budget" | "no_price" | "no_impact" | "later" })[];
  bought: ShoppingIdea[];
  ideasAt: string | null;
  closetSize: number;
}

export type Decision = "comprar" | "comprar_en_descuento" | "no_comprar";

export interface PurchaseCheckView {
  id: string;
  status: string;
  createdAt: string;
  photoUrls: (string | null)[];
  inList: { id: string; status: string } | null;
  garments: {
    id: string;
    code: string | null;
    category: GarmentCategory | null;
    thumbUrl: string | null;
    cutoutUrl: string | null;
  }[];
  check: {
    ai: {
      calidad_foto: { ok: boolean; problema: string | null };
      favorece: {
        color: "si" | "regular" | "no";
        fit: "si" | "regular" | "no";
        explicacion: string;
      };
      repite: string[];
      supuesto_usos: string;
      razon: string;
      precio_objetivo_cop: { min: number; max: number } | null;
      siguiente_paso: string;
    };
    item: {
      description: string;
      category: GarmentCategory;
      color: string | null;
      priceCop: number | null;
      store: string | null;
    };
    impact: ShoppingIdea["impact"] & {};
    costPerUseCop: number | null;
    usesPerYear: number;
    remainingThisMonthCop: number;
    listMatch: { id: string; description: string } | null;
    decision: Decision;
    adjustment: string | null;
  } | null;
}

export const SHOPPING_KEY = ["shopping"] as const;
const CHECKS_KEY = ["shopping-checks"] as const;

export const cop = (n: number) => `$${n.toLocaleString("es-CO")}`;
export const priceRange = (i: Pick<ShoppingIdea, "priceMinCop" | "priceMaxCop">) =>
  i.priceMinCop == null && i.priceMaxCop == null
    ? "sin precio"
    : i.priceMinCop === i.priceMaxCop || i.priceMinCop == null || i.priceMaxCop == null
      ? cop((i.priceMaxCop ?? i.priceMinCop)!)
      : `${cop(i.priceMinCop)} – ${cop(i.priceMaxCop)}`;

export function useShopping() {
  return useQuery({ queryKey: SHOPPING_KEY, queryFn: () => api<ShoppingView>("/v1/shopping") });
}

export function useRefreshIdeas() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<ShoppingView>("/v1/shopping/ideas", { method: "POST" }),
    onSuccess: (v) => queryClient.setQueryData(SHOPPING_KEY, v),
  });
}

export function useUpdateIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      status: "SUGGESTED" | "BOUGHT" | "DISCARDED";
      pricePaidCop?: number | null;
    }) =>
      api<ShoppingView>(`/v1/shopping/items/${v.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: v.status, pricePaidCop: v.pricePaidCop }),
      }),
    onSuccess: (v) => queryClient.setQueryData(SHOPPING_KEY, v),
  });
}

export function useDeleteIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/shopping/items/${id}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: SHOPPING_KEY }),
  });
}

export function useChecks() {
  return useQuery({
    queryKey: CHECKS_KEY,
    queryFn: () =>
      api<{
        checks: {
          id: string;
          createdAt: string;
          decision: Decision | null;
          description: string | null;
          priceCop: number | null;
          photoUrl: string | null;
        }[];
      }>("/v1/shopping/checks"),
  });
}

export function useCheck(id: string | undefined) {
  return useQuery({
    queryKey: ["shopping-check", id],
    queryFn: () => api<PurchaseCheckView>(`/v1/shopping/checks/${id}`),
    enabled: !!id,
  });
}

/** Sube la(s) foto(s) y pregunta "¿Lo compro?" (≈ 15-25 s). */
export function useCheckPurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (v: { files: File[]; priceCop: number | null; store: string | null }) => {
      const ups = await uploadPhotos("evaluations", v.files);
      const paths = ups.flatMap((u) => (u.ok ? [u.storagePath] : []));
      if (paths.length === 0)
        throw new ApiError(0, "upload", "No se pudo subir la foto. Revisa tu conexión.");
      return api<PurchaseCheckView>("/v1/shopping/checks", {
        method: "POST",
        body: JSON.stringify({ photoPaths: paths, priceCop: v.priceCop, store: v.store }),
      });
    },
    onSuccess: (c) => {
      queryClient.setQueryData(["shopping-check", c.id], c);
      void queryClient.invalidateQueries({ queryKey: CHECKS_KEY });
    },
  });
}

export function useAddCheck(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bought: boolean) =>
      api<PurchaseCheckView>(`/v1/shopping/checks/${id}/add`, {
        method: "POST",
        body: JSON.stringify({ bought }),
      }),
    onSuccess: (c) => {
      queryClient.setQueryData(["shopping-check", id], c);
      void queryClient.invalidateQueries({ queryKey: SHOPPING_KEY });
    },
  });
}

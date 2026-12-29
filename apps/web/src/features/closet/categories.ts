import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CATEGORY_LABELS, type GarmentCategory } from "@pv/shared";
import { api } from "../../lib/api.ts";
import { GARMENTS_KEY } from "./garments.ts";

/** Categorías propias ("Buzos tejidos"), cada una con su tipo base. */
export interface ClosetCategory {
  id: string;
  name: string;
  base: GarmentCategory;
  count: number;
}

export const CATEGORIES_KEY = ["categories"] as const;

/** Cómo se explica cada tipo base al crear una categoría. */
export const BASE_HINTS: Record<GarmentCategory, string> = {
  TOP: "Arriba: camisetas, camisas, blusas, buzos, tops",
  BOTTOM: "Abajo: pantalones, jeans, faldas, shorts",
  DRESS: "De una pieza: vestidos, enterizos",
  OUTERWEAR: "Encima: chaquetas, abrigos, blazers, chalecos",
  SHOES: "Zapatos, tenis, sandalias, botas",
  ACCESSORY: "Accesorios: bolsos, cinturones, joyas, gorras",
};

export function useCategories() {
  return useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: async () => (await api<{ categories: ClosetCategory[] }>("/v1/categories")).categories,
    staleTime: 5 * 60_000,
  });
}

/** Nombre para mostrar de una prenda: su categoría propia o la del tipo base. */
export function categoryName(
  cats: ClosetCategory[] | undefined,
  g: { category: GarmentCategory | null; customCategoryId?: string | null },
): string {
  const own = g.customCategoryId ? cats?.find((c) => c.id === g.customCategoryId) : undefined;
  return own?.name ?? (g.category ? CATEGORY_LABELS[g.category] : "Sin categoría");
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY });
    void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
    void queryClient.invalidateQueries({ queryKey: ["garment"] });
  };
}

export function useCreateCategory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { name: string; base: GarmentCategory }) =>
      api<ClosetCategory>("/v1/categories", { method: "POST", body: JSON.stringify(v) }),
    onSuccess: invalidate,
  });
}

export function useUpdateCategory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...v }: { id: string; name?: string; base?: GarmentCategory }) =>
      api<{ ok: boolean; moved: number }>(`/v1/categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify(v),
      }),
    onSuccess: invalidate,
  });
}

export function useDeleteCategory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/categories/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
}

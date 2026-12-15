import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DELETE_CONFIRM_WORD, OCCASIONS, type MeUpdate, type Occasion } from "@pv/shared";
import { api } from "../../lib/api.ts";

export interface Me {
  id: string;
  displayName: string | null;
  heightCm: number | null;
  sizes: { top?: string; bottom?: string; shoes?: string } | null;
  monthlyBudgetCop: number;
  city: string;
  weeklyOccasions: Partial<Record<Occasion, number>> | null;
  stylesLiked: string[];
  stylesDisliked: string[];
  references: string[];
  preferredStores: string[];
  declaredRules: string[];
  onboardedAt: string | null;
  consent: { service: boolean; serviceAt: string | null; research: boolean; version: number };
}

export const ME_KEY = ["me"] as const;

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: () => api<Me>("/v1/me"), staleTime: 5 * 60_000 });
}

export function useUpdateMe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: MeUpdate) =>
      api<Me>("/v1/me", { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: (me) => queryClient.setQueryData(ME_KEY, me),
  });
}

/** Acepta el uso para el servicio; `research` es aparte y se puede cambiar después. */
export function useGiveConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (research: boolean) =>
      api<Me>("/v1/me/consent", {
        method: "POST",
        body: JSON.stringify({ service: true, research }),
      }),
    onSuccess: (me) => queryClient.setQueryData(ME_KEY, me),
  });
}

/** Borra cuenta, fotos y prendas. Quien llama cierra la sesión y limpia la caché. */
export function useDeleteAll() {
  return useMutation({
    mutationFn: () =>
      api<{ deleted: true; objects: number }>("/v1/me/data", {
        method: "DELETE",
        body: JSON.stringify({ confirm: DELETE_CONFIRM_WORD }),
      }),
  });
}

/** Estado editable de los formularios (texto en los campos numéricos para poder borrarlos). */
export interface Draft {
  displayName: string;
  heightCm: string;
  sizes: { top: string; bottom: string; shoes: string };
  monthlyBudgetCop: string;
  city: string;
  weeklyOccasions: Record<Occasion, number>;
  stylesLiked: string[];
  stylesDisliked: string[];
  references: string[];
  preferredStores: string[];
  declaredRules: string[];
}

export type DraftKey = keyof Draft;

export function draftFromMe(me: Me): Draft {
  return {
    displayName: me.displayName ?? "",
    heightCm: me.heightCm ? String(me.heightCm) : "",
    sizes: {
      top: me.sizes?.top ?? "",
      bottom: me.sizes?.bottom ?? "",
      shoes: me.sizes?.shoes ?? "",
    },
    monthlyBudgetCop: String(me.monthlyBudgetCop),
    city: me.city,
    weeklyOccasions: Object.fromEntries(
      OCCASIONS.map((o) => [o, me.weeklyOccasions?.[o] ?? 0]),
    ) as Record<Occasion, number>,
    stylesLiked: me.stylesLiked,
    stylesDisliked: me.stylesDisliked,
    references: me.references,
    preferredStores: me.preferredStores,
    declaredRules: me.declaredRules,
  };
}

const digits = (s: string) => s.replace(/\D/g, "");

/** Convierte las claves indicadas del borrador al formato de PATCH /v1/me. */
export function patchFromDraft(d: Draft, keys: readonly DraftKey[]): MeUpdate {
  const p: MeUpdate = {};
  for (const k of keys) {
    switch (k) {
      case "heightCm":
        p.heightCm = digits(d.heightCm) ? Number(digits(d.heightCm)) : null;
        break;
      case "monthlyBudgetCop":
        p.monthlyBudgetCop = Number(digits(d.monthlyBudgetCop) || 0);
        break;
      case "weeklyOccasions":
        p.weeklyOccasions = Object.fromEntries(
          Object.entries(d.weeklyOccasions).filter(([, n]) => n > 0),
        );
        break;
      default:
        (p as Record<string, unknown>)[k] = d[k];
    }
  }
  return p;
}

export const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

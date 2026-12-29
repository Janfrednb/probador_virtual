import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";

export interface TryOnSettings {
  available: boolean;
  provider: string | null;
  enabled: boolean;
  hasBodyPhoto: boolean;
  dailyLimit: number;
  usedToday: number;
  monthUsd: number;
  monthCapUsd: number;
  costPerOutfitUsd: number | null;
}

export interface TryOnView {
  status: "none" | "PENDING" | "PROCESSING" | "READY" | "ERROR";
  url: string | null;
}

const SETTINGS_KEY = ["tryon-settings"] as const;

export function useTryOnSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api<TryOnSettings>("/v1/tryon/settings"),
    staleTime: 60_000,
  });
}

export function useUpdateTryOnSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: { enabled?: boolean; dailyLimit?: number }) =>
      api<TryOnSettings>("/v1/tryon/settings", { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: (s) => {
      queryClient.setQueryData(SETTINGS_KEY, s);
      // El probador vuelve a pedir la pila (con o sin imágenes puestas).
      void queryClient.invalidateQueries({ queryKey: ["matches"] });
    },
  });
}

/** Imagen puesta de una pinta; mientras se genera, se consulta cada 4 s. */
export function useTryOn(outfitId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["tryon", outfitId],
    queryFn: () => api<TryOnView>(`/v1/tryon/${outfitId}`),
    enabled,
    refetchInterval: (q) =>
      q.state.data?.status === "PENDING" || q.state.data?.status === "PROCESSING" ? 4000 : false,
  });
}

export function useRequestTryOn(outfitId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (retry: boolean) =>
      api<TryOnView>(`/v1/tryon/${outfitId}`, {
        method: "POST",
        body: JSON.stringify({ retry }),
      }),
    onSuccess: (v) => {
      queryClient.setQueryData(["tryon", outfitId], v);
      void queryClient.invalidateQueries({ queryKey: SETTINGS_KEY });
    },
  });
}

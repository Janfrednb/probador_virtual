import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CONTRASTS, ProfileRule, StyleProfileUpdate, SUBTONES } from "@pv/shared";
import { api } from "../../lib/api.ts";

export interface StyleProfile {
  targetStyle: string;
  priorities: string[];
  palette: { nombre: string; hex: string; uso: string }[];
  avoid: { nombre: string; hex: string; motivo: string }[];
  subtone: (typeof SUBTONES)[number] | null;
  contrast: (typeof CONTRASTS)[number] | null;
  colorConfidence: number | null;
  lightNote: string | null;
  rules: (ProfileRule & { id: string })[];
  editedByUser: boolean;
  aiVersion: string | null;
  updatedAt: string;
}

export const PROFILE_KEY = ["style-profile"] as const;

export function useStyleProfile() {
  return useQuery({
    queryKey: PROFILE_KEY,
    queryFn: async () => (await api<{ profile: StyleProfile | null }>("/v1/profile")).profile,
  });
}

export function useSaveStyleProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (p: StyleProfileUpdate) =>
      (
        await api<{ profile: StyleProfile }>("/v1/profile", {
          method: "PUT",
          body: JSON.stringify(p),
        })
      ).profile,
    onSuccess: (p) => queryClient.setQueryData(PROFILE_KEY, p),
  });
}

export function useDeleteStyleProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/v1/profile", { method: "DELETE" }),
    onSuccess: () => queryClient.setQueryData(PROFILE_KEY, null),
  });
}

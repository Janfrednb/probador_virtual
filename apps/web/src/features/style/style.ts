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
  faceShape: string | null;
  proportions: Proportions | null;
  summary: string | null;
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

// ───────────── 2.8/2.9: perfil propuesto por la IA ─────────────

export type ProfileBlock =
  "colores" | "estilo" | "prioridades" | "reglas" | "proporciones" | "cara";
export const ALL_BLOCKS: ProfileBlock[] = [
  "colores",
  "estilo",
  "prioridades",
  "reglas",
  "proporciones",
  "cara",
];

export interface Proportions {
  observaciones?: string[];
  recomendaciones?: { aspecto: string; recomendacion: string; por_que: string }[];
  implicaciones_cara?: string[];
}

export interface ProfileProposal {
  targetStyle: string;
  priorities: string[];
  palette: StyleProfile["palette"];
  avoid: StyleProfile["avoid"];
  subtone: StyleProfile["subtone"];
  contrast: StyleProfile["contrast"];
  rules: StyleProfile["rules"];
  colorConfidence: number;
  lightNote: string | null;
  proportions: Required<Pick<Proportions, "observaciones" | "recomendaciones">>;
  faceShape: string;
  faceConfidence: number;
  faceImplications: string[];
  summary: string;
  nextStep: string;
  photoQuality: { tipo: string; ok: boolean; problema: string | null }[];
}

export interface ProfileDraft {
  status: "PENDING" | "PROCESSING" | "READY" | "ERROR";
  error: string | null;
  updatedAt: string;
  proposal: ProfileProposal | null;
}

const DRAFT_KEY = ["style-profile", "draft"] as const;
const busy = (d: ProfileDraft | null | undefined) =>
  d?.status === "PENDING" || d?.status === "PROCESSING";

export function useProfileDraft() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: DRAFT_KEY,
    queryFn: async () => {
      const prev = queryClient.getQueryData<ProfileDraft | null>(DRAFT_KEY);
      const { draft } = await api<{ draft: ProfileDraft | null }>("/v1/profile/draft");
      // Terminó de generarse: el perfil pudo haberse aplicado (si no había uno).
      // exact: DRAFT_KEY empieza con PROFILE_KEY; sin exact se cancelaría esta misma consulta.
      if (busy(prev) && !busy(draft))
        void queryClient.invalidateQueries({ queryKey: PROFILE_KEY, exact: true });
      return draft;
    },
    refetchInterval: (q) => (busy(q.state.data) ? 3000 : false),
  });
}

export function useGenerateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await api<{ draft: ProfileDraft }>("/v1/profile/generate", { method: "POST" })).draft,
    onSuccess: (d) => queryClient.setQueryData(DRAFT_KEY, d),
  });
}

export function useAcceptBlocks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (blocks: ProfileBlock[]) =>
      (
        await api<{ profile: StyleProfile }>("/v1/profile/accept", {
          method: "POST",
          body: JSON.stringify({ blocks }),
        })
      ).profile,
    onSuccess: (p) => queryClient.setQueryData(PROFILE_KEY, p),
  });
}

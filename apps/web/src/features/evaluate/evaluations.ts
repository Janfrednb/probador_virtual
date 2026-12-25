import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GarmentCategory, Occasion } from "@pv/shared";
import type { OutfitEvaluationResult } from "@pv/shared/ai";
import { api, ApiError } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";
import { GARMENTS_KEY } from "../closet/garments.ts";

export interface EvaluationDetail {
  id: string;
  status: string;
  verdict: OutfitEvaluationResult["veredicto"] | null;
  outfitId: string | null;
  createdAt: string;
  result: OutfitEvaluationResult | null;
  photoUrl: string | null;
  garments: {
    id: string;
    code: string | null;
    category: GarmentCategory | null;
    subcategory: string | null;
    primaryColor: string | null;
    thumbUrl: string | null;
  }[];
}

export interface EvaluationSummary {
  id: string;
  verdict: EvaluationDetail["verdict"];
  outfitId: string | null;
  createdAt: string;
  titular: string | null;
  photoUrl: string | null;
}

const LIST_KEY = ["evaluations"] as const;
const detailKey = (id: string) => ["evaluations", id] as const;

export function useEvaluations() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: async () =>
      (await api<{ evaluations: EvaluationSummary[] }>("/v1/evaluations")).evaluations,
    staleTime: 30 * 60_000, // URLs firmadas: 1 h
  });
}

export function useEvaluation(id: string) {
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => api<EvaluationDetail>(`/v1/evaluations/${id}`),
    staleTime: 30 * 60_000,
  });
}

/** Sube la foto y pide la evaluación (≈ 15-25 s en total). */
export function useEvaluate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (v: { file: File; occasion: Occasion | null; codes: string[] }) => {
      const [up] = await uploadPhotos("evaluations", [v.file]);
      if (!up?.ok) throw new ApiError(0, "upload", "No se pudo subir la foto. Revisa tu conexión.");
      return api<EvaluationDetail>("/v1/evaluations", {
        method: "POST",
        body: JSON.stringify({ photoPath: up.storagePath, occasion: v.occasion, codes: v.codes }),
      });
    },
    onSuccess: (e) => {
      queryClient.setQueryData(detailKey(e.id), e);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY, exact: true });
    },
  });
}

/** "Guardar como pinta" o "Me lo puse hoy". */
export function useEvaluationAction(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: "save-outfit" | "wore-today") =>
      api<{ outfitId: string; signature: string; created?: boolean; counted?: boolean }>(
        `/v1/evaluations/${id}/${action}`,
        { method: "POST" },
      ),
    onSuccess: (r, action) => {
      queryClient.setQueryData<EvaluationDetail>(detailKey(id), (e) =>
        e ? { ...e, outfitId: r.outfitId } : e,
      );
      if (action === "wore-today") void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
    },
  });
}

export const VERDICT_TEXT: Record<NonNullable<EvaluationDetail["verdict"]>, string> = {
  funciona: "Funciona",
  funciona_con_ajustes: "Funciona con ajustes",
  no_funciona: "No funciona",
};

export const VERDICT_STYLE: Record<NonNullable<EvaluationDetail["verdict"]>, string> = {
  funciona: "bg-[#5d7a4a] text-hueso",
  funciona_con_ajustes: "bg-camel text-carbon",
  no_funciona: "bg-terracota text-hueso",
};

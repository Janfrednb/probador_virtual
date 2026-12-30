import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";

export interface HairCut {
  nombre: string;
  por_que: string;
  instrucciones_barbero: string[];
  frase_para_pedirlo: string;
  mantenimiento_semanas: number;
}

export interface HairResult {
  calidad_fotos: { ok: boolean; problema: string | null };
  analisis: {
    forma_cara: string;
    pelo: { textura: string; densidad: string; notas: string };
    barba: { zonas_densas: string[]; zonas_menos_densas: string[] } | null;
  };
  cortes: HairCut[];
  barba: { estilo: string; largos: { zona: string; largo: string }[]; lineas: string } | null;
  peinado: { producto: string; pasos: string[]; minutos: number };
  comparacion_antes_despues: string | null;
  siguiente_paso: string;
}

export interface HairCheck {
  id: string;
  status: string;
  createdAt: string;
  goal: string | null;
  result: HairResult | null;
  frontUrl: string | null;
  profileUrl: string | null;
  before: { id: string; createdAt: string; frontUrl: string | null } | null;
}

export interface HairSummary {
  id: string;
  createdAt: string;
  cut: string | null;
  frontUrl: string | null;
}

const LIST_KEY = ["hair"] as const;
const detailKey = (id: string) => ["hair", id] as const;

export function useHairChecks() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: async () => (await api<{ checks: HairSummary[] }>("/v1/hair")).checks,
  });
}

export function useHairCheck(id: string) {
  return useQuery({ queryKey: detailKey(id), queryFn: () => api<HairCheck>(`/v1/hair/${id}`) });
}

export function useAnalyzeHair() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (v: { front: File; profile: File | null; goal: string }) => {
      const ups = await uploadPhotos("evaluations", v.profile ? [v.front, v.profile] : [v.front]);
      if (ups.some((u) => !u.ok))
        throw new ApiError(0, "upload", "No se pudo subir la foto. Revisa tu conexión.");
      const paths = ups.map((u) => (u.ok ? u.storagePath : ""));
      return api<HairCheck>("/v1/hair", {
        method: "POST",
        body: JSON.stringify({
          frontPath: paths[0],
          profilePath: paths[1] ?? null,
          goal: v.goal.trim() || undefined,
        }),
      });
    },
    onSuccess: (c) => {
      queryClient.setQueryData(detailKey(c.id), c);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY, exact: true });
    },
  });
}

export function useDeleteHair() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/v1/hair/${id}`, { method: "DELETE" }),
    onSuccess: (_v, id) => {
      queryClient.removeQueries({ queryKey: detailKey(id) });
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
    },
  });
}

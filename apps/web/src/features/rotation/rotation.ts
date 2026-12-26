import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GarmentCategory, Occasion } from "@pv/shared";
import { ApiError, api } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";
import { GARMENTS_KEY, detailKey } from "../closet/garments.ts";
import type { CardGarment } from "../probador/matches.ts";

/** Uso y rotación (Fase 4): registro diario, alertas, análisis, "Salir de la ropa", estadísticas. */

export interface TodayOutfit {
  id: string;
  name: string | null;
  garments: CardGarment[];
}
export interface TodayView {
  today: string;
  logs: { id: string; daysAgo: number; outfitId: string | null; garments: CardGarment[] }[];
  planned: TodayOutfit | null;
  liked: TodayOutfit[];
  recent: TodayOutfit[];
}

export interface Analysis {
  causas: { tipo: string; explicacion: string }[];
  accion: "probar" | "arreglar" | "vender" | "regalar";
  outfit_para_probar: string[];
  arreglo: { descripcion: string; costo_min: number; costo_max: number } | null;
  marketplace: {
    titulo: string;
    descripcion: string;
    precio_min: number;
    precio_max: number;
  } | null;
  siguiente_paso: string;
}
export type AnalysisStatus = "PENDING" | "PROCESSING" | "READY" | "ERROR" | null;

export interface RotationAlert {
  id: string;
  type: "ROTATE_30D" | "DECIDE_90D";
  garment: CardGarment & {
    idleDays: number;
    wearCount: number;
    priceCop: number | null;
    costPerUse: number | null;
    analysis: Analysis | null;
    analysisStatus: AnalysisStatus;
  };
}

export interface OutgoingGarment extends CardGarment {
  status: "TO_SELL" | "TO_GIVE";
  priceCop: number | null;
  size: string | null;
  marketplaceText: string | null;
  analysisStatus: AnalysisStatus;
}

export interface StatGarment extends CardGarment {
  wearCount: number;
  idleDays: number;
  costPerUse: number | null;
  priceCop: number | null;
}
export interface ClosetStats {
  total: number;
  usedLast30: number;
  checkInsLast30: number;
  mostUsed: StatGarment[];
  neverUsed: StatGarment[];
  keys: (StatGarment & { outfits: number })[];
  orphans: (StatGarment & { partners: number })[];
  costPerUse: StatGarment[];
}

export const TODAY_KEY = ["wear", "today"] as const;
export const ALERTS_KEY = ["rotation"] as const;
const OUTGOING_KEY = ["rotation", "outgoing"] as const;
const STATS_KEY = ["rotation", "stats"] as const;

const analyzing = (s: AnalysisStatus) => s === "PENDING" || s === "PROCESSING";

export function useToday() {
  return useQuery({ queryKey: TODAY_KEY, queryFn: () => api<TodayView>("/v1/wear/today") });
}

export interface CheckInInput {
  outfitId?: string;
  garmentIds?: string[];
  occasion?: Occasion;
  daysAgo?: number;
  photo?: File;
}

/** Al registrar cambian usos, alertas y estadísticas. */
function invalidateWear(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: TODAY_KEY });
  void queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
  void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
  void queryClient.invalidateQueries({ queryKey: ["garment"] });
  void queryClient.invalidateQueries({ queryKey: ["matches"] });
}

export function useCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ photo, ...input }: CheckInInput) => {
      let photoPath: string | undefined;
      if (photo) {
        const [up] = await uploadPhotos("evaluations", [photo]);
        if (!up?.ok) throw new ApiError(0, "upload", "No se pudo subir la foto.");
        photoPath = up.storagePath;
      }
      return api<{ wearLogId: string; counted: boolean }>("/v1/wear", {
        method: "POST",
        body: JSON.stringify({ ...input, photoPath }),
      });
    },
    onSettled: () => invalidateWear(queryClient),
  });
}

export function useUndoWear() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/wear/${id}`, { method: "DELETE" }),
    onMutate: (id) =>
      queryClient.setQueryData<TodayView>(TODAY_KEY, (t) =>
        t ? { ...t, logs: t.logs.filter((l) => l.id !== id) } : t,
      ),
    onSettled: () => invalidateWear(queryClient),
  });
}

export function useAlerts() {
  return useQuery({
    queryKey: ALERTS_KEY,
    queryFn: async () => (await api<{ alerts: RotationAlert[] }>("/v1/rotation")).alerts,
    refetchInterval: (q) =>
      q.state.data?.some((a) => analyzing(a.garment.analysisStatus)) ? 3000 : false,
  });
}

export type AlertAction = "snooze" | "probar" | "arreglar" | "vender" | "regalar";

export function useActOnAlert() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: AlertAction }) =>
      api(`/v1/rotation/${id}`, { method: "POST", body: JSON.stringify({ action }) }),
    onMutate: ({ id }) =>
      queryClient.setQueryData<RotationAlert[]>(ALERTS_KEY, (a) => a?.filter((x) => x.id !== id)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["rotation"] });
      void queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["garment"] });
    },
  });
}

/** Pide el análisis de una prenda ("¿por qué no la uso?" o, con sell, el anuncio). */
export function useAnalyze() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ garmentId, sell }: { garmentId: string; sell?: boolean }) =>
      api<{ queued: boolean }>(`/v1/rotation/analyze/${garmentId}`, {
        method: "POST",
        body: JSON.stringify(sell ? { sell } : {}),
      }),
    onSuccess: (_r, { garmentId }) => {
      const mark = <T extends { id: string; analysisStatus?: AnalysisStatus }>(g: T): T =>
        g.id === garmentId ? { ...g, analysisStatus: "PENDING" } : g;
      queryClient.setQueryData<RotationAlert[]>(ALERTS_KEY, (a) =>
        a?.map((x) => ({ ...x, garment: mark(x.garment) })),
      );
      queryClient.setQueryData<OutgoingGarment[]>(OUTGOING_KEY, (o) => o?.map(mark));
      void queryClient.invalidateQueries({ queryKey: detailKey(garmentId) });
    },
  });
}

export function useOutgoing() {
  return useQuery({
    queryKey: OUTGOING_KEY,
    queryFn: async () =>
      (await api<{ garments: OutgoingGarment[] }>("/v1/rotation/outgoing")).garments,
    refetchInterval: (q) => (q.state.data?.some((g) => analyzing(g.analysisStatus)) ? 3000 : false),
  });
}

export function useClosetStats() {
  return useQuery({
    queryKey: STATS_KEY,
    queryFn: () => api<ClosetStats>("/v1/rotation/stats/closet"),
  });
}

export const isAnalyzing = analyzing;

export const CAUSE_LABELS: Record<string, string> = {
  fit: "El fit",
  color_fuera_de_paleta: "El color",
  no_combina: "Combina con poco",
  ocasion_rara: "Ocasión rara",
  mantenimiento: "Mantenimiento",
  estado: "Su estado",
  duplicada: "Tienes otra parecida",
};

export const ACTION_LABELS: Record<Analysis["accion"], string> = {
  probar: "Pruébala",
  arreglar: "Llévala a arreglar",
  vender: "Véndela",
  regalar: "Regálala",
};

export const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

export type { GarmentCategory };

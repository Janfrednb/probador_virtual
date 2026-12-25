import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateTripInput, GarmentCategory, TripClimate, TripOccasion } from "@pv/shared";
import { api } from "../../lib/api.ts";

type PlanStatus = "PENDING" | "PROCESSING" | "READY" | "ERROR";

export interface TripSummary {
  id: string;
  destination: string;
  startDate: string;
  planStatus: PlanStatus;
  dayCount: number;
}

export interface TripGarment {
  id: string;
  code: string | null;
  category: GarmentCategory | null;
  subcategory: string | null;
  primaryColor: string | null;
  status: string;
  thumbUrl: string | null;
  photoUrl: string | null;
}

export interface TripDetail {
  id: string;
  destination: string;
  startDate: string;
  climate: TripClimate;
  rain: boolean;
  notes: string | null;
  planStatus: PlanStatus;
  planError: string | null;
  planNote: string | null;
  gaps: string[];
  days: {
    dayIndex: number;
    date: string;
    occasion: TripOccasion;
    why: string | null;
    outfit: { id: string; signature: string; garments: TripGarment[] } | null;
  }[];
  packing: (TripGarment & { packed: boolean; uses: number })[];
}

const TRIPS_KEY = ["trips"] as const;
const tripKey = (id: string) => ["trips", id] as const;

const planning = (s: PlanStatus | undefined) => s === "PENDING" || s === "PROCESSING";

export function useTrips() {
  return useQuery({
    queryKey: TRIPS_KEY,
    queryFn: async () => (await api<{ trips: TripSummary[] }>("/v1/trips")).trips,
    refetchInterval: (q) => (q.state.data?.some((t) => planning(t.planStatus)) ? 4000 : false),
  });
}

/** Detalle; mientras la IA arma el plan, se consulta cada 3 s. */
export function useTrip(id: string) {
  return useQuery({
    queryKey: tripKey(id),
    queryFn: () => api<TripDetail>(`/v1/trips/${id}`),
    refetchInterval: (q) => (planning(q.state.data?.planStatus) ? 3000 : false),
    // Las URLs firmadas de las fotos duran 1 h.
    staleTime: 30 * 60_000,
  });
}

export function useCreateTrip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTripInput) =>
      api<{ id: string }>("/v1/trips", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: TRIPS_KEY }),
  });
}

/** "Lo empaqué": se marca al instante y se guarda por detrás. */
export function useSetPacked(tripId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { garmentId: string; packed: boolean }) =>
      api(`/v1/trips/${tripId}/packed`, { method: "POST", body: JSON.stringify(v) }),
    onMutate: ({ garmentId, packed }) => {
      queryClient.setQueryData<TripDetail>(tripKey(tripId), (t) =>
        t
          ? { ...t, packing: t.packing.map((g) => (g.id === garmentId ? { ...g, packed } : g)) }
          : t,
      );
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: tripKey(tripId) }),
  });
}

/** Cambia la pinta de un día y espera a que el trabajo termine. */
export function useSwapDay(tripId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (dayIndex: number) => {
      const { jobId } = await api<{ jobId: string }>(`/v1/trips/${tripId}/days/${dayIndex}/swap`, {
        method: "POST",
      });
      for (let i = 0; i < 90; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const { job } = await api<{ job: { status: PlanStatus } }>(`/v1/jobs/${jobId}`);
        if (job.status === "READY") return;
        if (job.status === "ERROR") throw new Error("swap_failed");
      }
      throw new Error("swap_timeout");
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: tripKey(tripId) }),
  });
}

export function useReplan(tripId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/v1/trips/${tripId}/replan`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: tripKey(tripId) }),
  });
}

export function useDeleteTrip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/trips/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => {
      queryClient.removeQueries({ queryKey: tripKey(id) });
      void queryClient.invalidateQueries({ queryKey: TRIPS_KEY });
    },
  });
}

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "Lun 11 ene" a partir de la fecha guardada (medianoche UTC). */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateWeekInput, Occasion } from "@pv/shared";
import { api } from "../../lib/api.ts";
import type { CardGarment } from "../probador/matches.ts";

export interface WeekDay {
  dayIndex: number;
  date: string;
  occasion: Occasion | null;
  why: string | null;
  swapping: boolean;
  outfit: { id: string; garments: CardGarment[] } | null;
}

export interface Week {
  id: string;
  weekStart: string;
  planStatus: "PENDING" | "PROCESSING" | "READY" | "ERROR";
  planError: string | null;
  planNote: string | null;
  days: WeekDay[];
}

export const weekKey = (start: string) => ["week", start] as const;
const busy = (w: Week | null | undefined) =>
  !!w &&
  (w.planStatus === "PENDING" || w.planStatus === "PROCESSING" || w.days.some((d) => d.swapping));

export function useWeek(start: string) {
  return useQuery({
    queryKey: weekKey(start),
    queryFn: async () => (await api<{ week: Week | null }>(`/v1/weeks?start=${start}`)).week,
    refetchInterval: (q) => (busy(q.state.data) ? 3000 : false),
  });
}

export function useCreateWeek(start: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateWeekInput) =>
      api<Week>("/v1/weeks", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (w) => queryClient.setQueryData(weekKey(start), w),
  });
}

export function useSwapWeekDay(start: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, day }: { id: string; day: number }) =>
      api(`/v1/weeks/${id}/days/${day}/swap`, { method: "POST" }),
    onMutate: ({ day }) => {
      queryClient.setQueryData<Week | null>(weekKey(start), (w) =>
        w
          ? { ...w, days: w.days.map((d) => (d.dayIndex === day ? { ...d, swapping: true } : d)) }
          : w,
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: weekKey(start) }),
  });
}

export function useDeleteWeek(start: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/v1/weeks/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.setQueryData(weekKey(start), null),
  });
}

/** Lunes (YYYY-MM-DD) de la semana de hoy en Colombia, más `offset` semanas. */
export function mondayOf(offset = 0, now = new Date()): string {
  const co = new Date(now.getTime() - 5 * 3_600_000);
  const d = new Date(Date.UTC(co.getUTCFullYear(), co.getUTCMonth(), co.getUTCDate()));
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back + 7 * offset);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function weekDayLabel(start: string, i: number): string {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i);
  return `${WEEKDAYS[i]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

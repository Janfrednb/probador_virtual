import { z } from "zod";
import { OCCASIONS, type Occasion } from "./enums.ts";

/** Fase 3: probador (swipe) y plan semanal. Lo comparten la web y la API. */

export const MATCH_CLIMATES = ["CALOR", "TEMPLADO", "FRIO"] as const;
export type MatchClimate = (typeof MATCH_CLIMATES)[number];

export const MATCH_CLIMATE_LABELS: Record<MatchClimate, string> = {
  CALOR: "Calor",
  TEMPLADO: "Templado",
  FRIO: "Frío",
};

/** Ocasiones con nombre corto para los chips del probador. */
export const MATCH_OCCASION_LABELS: Record<Occasion, string> = {
  ESTUDIO: "Estudio",
  CLIENTES: "Clientes",
  SALIDA: "Salida",
  CASUAL: "Casual",
  EVENTO: "Evento",
  DEPORTE: "Deporte",
};

/** Días sin usarla para que una prenda cuente como "no uso hace rato". */
export const FORGOTTEN_DAYS = 30;

/** Tarjetas que arma cada tanda; al quedar MATCH_REFILL_AT o menos se pide otra en segundo plano. */
export const MATCH_BATCH = 10;
export const MATCH_REFILL_AT = 7;

const bool = z
  .union([z.boolean(), z.enum(["1", "0", "true", "false"])])
  .transform((v) => v === true || v === "1" || v === "true");

/** Filtros del probador (query string o cuerpo JSON). */
export const MatchFiltersSchema = z
  .object({
    occasion: z.enum(OCCASIONS).optional(),
    climate: z.enum(MATCH_CLIMATES).optional(),
    rain: bool.optional(),
    forgotten: bool.optional(),
  })
  .strip();
export type MatchFilters = {
  occasion?: Occasion;
  climate?: MatchClimate;
  rain?: boolean;
  forgotten?: boolean;
};

/** Clave estable de un juego de filtros: cada combinación tiene su propia pila. */
export function filterKey(f: MatchFilters): string {
  return [
    f.occasion ?? "-",
    f.climate ?? "-",
    f.rain ? "lluvia" : "-",
    f.forgotten ? "olvidadas" : "-",
  ].join("|");
}

export const SWIPE_ACTIONS = ["LIKE", "DISLIKE"] as const;
export type SwipeActionInput = (typeof SWIPE_ACTIONS)[number];

export const SwipeSchema = z
  .object({
    cardId: z.uuid(),
    action: z.enum(SWIPE_ACTIONS),
    dwellMs: z.number().int().min(0).max(3_600_000).optional(),
  })
  .strict();

/** Plan semanal: lunes a domingo; null = día libre (sin pinta). */
export const CreateWeekSchema = z
  .object({
    /** YYYY-MM-DD del lunes. */
    weekStart: z.iso.date(),
    days: z.array(z.enum(OCCASIONS).nullable()).length(7),
  })
  .strict()
  .refine((w) => new Date(`${w.weekStart}T00:00:00Z`).getUTCDay() === 1, {
    message: "La semana empieza el lunes",
  })
  .refine((w) => w.days.some(Boolean), { message: "Elige la ocasión de al menos un día" });
export type CreateWeekInput = z.input<typeof CreateWeekSchema>;

/** Categorías "visibles" que no se repiten en días seguidos del plan semanal. */
export const WEEK_NO_REPEAT_CATEGORIES = ["TOP", "DRESS", "OUTERWEAR"] as const;

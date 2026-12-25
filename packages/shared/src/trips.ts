import { z } from "zod";

/** Planificador de viaje (2.15): lo comparten la web (formulario) y la API (validación). */

export const MAX_TRIP_DAYS = 14;

export const TRIP_OCCASIONS = [
  "OFICINA",
  "CLIENTES",
  "EVENTO",
  "SALIDA",
  "CASUAL",
  "VIAJE",
  "DEPORTE",
] as const;
export type TripOccasion = (typeof TRIP_OCCASIONS)[number];

export const TRIP_OCCASION_LABELS: Record<TripOccasion, string> = {
  OFICINA: "Oficina",
  CLIENTES: "Reunión con clientes",
  EVENTO: "Evento formal",
  SALIDA: "Cena o salida",
  CASUAL: "Casual",
  VIAJE: "Día de viaje",
  DEPORTE: "Deporte",
};

export const TRIP_CLIMATES = ["CALOR", "TEMPLADO", "FRIO"] as const;
export type TripClimate = (typeof TRIP_CLIMATES)[number];

export const TRIP_CLIMATE_LABELS: Record<TripClimate, string> = {
  CALOR: "Calor",
  TEMPLADO: "Templado",
  FRIO: "Frío",
};

export const CreateTripSchema = z
  .object({
    destination: z.string().trim().min(2).max(60),
    /** YYYY-MM-DD del primer día. */
    startDate: z.iso.date(),
    climate: z.enum(TRIP_CLIMATES),
    rain: z.boolean().default(false),
    /** Una ocasión por día, en orden. */
    days: z.array(z.enum(TRIP_OCCASIONS)).min(1).max(MAX_TRIP_DAYS),
    notes: z
      .string()
      .trim()
      .max(300)
      .transform((v) => v || null)
      .nullable()
      .default(null),
  })
  .strict();
export type CreateTripInput = z.input<typeof CreateTripSchema>;

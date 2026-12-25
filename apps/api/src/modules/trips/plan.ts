import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  TRIP_CLIMATE_LABELS,
  TRIP_OCCASION_LABELS,
  outfitSignature,
  type GarmentCategory,
  type TripClimate,
  type TripOccasion,
} from "@pv/shared";
import { buildContext } from "../ai/context.ts";
import { PLAN_TRIP_SYSTEM, PLAN_TRIP_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { PermanentJobError } from "../jobs/queue.ts";
import { AiQuotaError } from "../ai/usage.ts";

export const TRIP_PLAN_JOB = "trip.plan";
export const TRIP_SWAP_JOB = "trip.swap";

/** Cuántos viajes anteriores cuentan para "no repetir pintas". */
export const NO_REPEAT_TRIPS = 2;

/** Lo que devuelve la IA. Sin .transform(): el esquema se envía como JSON Schema. */
export const PlanResultSchema = z.object({
  dias: z.array(
    z.object({
      dia: z.number().int(),
      prendas: z.array(z.string()),
      por_que: z.string(),
    }),
  ),
  nota_maleta: z.string(),
  faltantes: z.array(z.string()),
});
export type PlanResult = z.infer<typeof PlanResultSchema>;

export interface PlanGarment {
  id: string;
  code: string;
  category: GarmentCategory;
}

export interface PlannedDay {
  dayIndex: number;
  garments: PlanGarment[];
  signature: string;
  why: string | null;
}

/**
 * Revisa lo que propuso la IA: códigos que existen, pintas completas, ninguna repetida dentro
 * del viaje ni prohibida. Determinista y sin base de datos para poder probarlo.
 * Un día vacío (el clóset no alcanzó) es válido: queda sin pinta y con "faltantes".
 */
export function validatePlan(
  result: PlanResult,
  ctx: { dayIndexes: number[]; inventory: Map<string, PlanGarment>; banned: Set<string> },
): { days: PlannedDay[]; problems: string[] } {
  const problems: string[] = [];
  const byLower = new Map([...ctx.inventory].map(([code, g]) => [code.toLowerCase(), g]));
  const seen = new Set<string>();
  const days: PlannedDay[] = [];

  for (const dayIndex of ctx.dayIndexes) {
    const d = result.dias.find((x) => x.dia === dayIndex);
    if (!d) {
      problems.push(`Falta el día ${dayIndex}.`);
      continue;
    }
    const codes = [...new Set(d.prendas.map((c) => c.replace(/\s+/g, "")))];
    if (codes.length === 0) {
      days.push({ dayIndex, garments: [], signature: "", why: d.por_que.trim() || null });
      continue;
    }
    const unknown = codes.filter((c) => !byLower.has(c.toLowerCase()));
    if (unknown.length > 0) {
      problems.push(`Día ${dayIndex}: ${unknown.join(", ")} no está en el INVENTARIO.`);
      continue;
    }
    const garments = codes.map((c) => byLower.get(c.toLowerCase())!);
    const count = (cat: GarmentCategory) => garments.filter((g) => g.category === cat).length;
    const complete = (count("TOP") > 0 && count("BOTTOM") > 0) || count("DRESS") > 0;
    if (!complete) {
      problems.push(`Día ${dayIndex}: le falta parte de arriba y de abajo, o un vestido.`);
      continue;
    }
    if (count("SHOES") > 1 || count("BOTTOM") > 1 || garments.length > 8) {
      problems.push(`Día ${dayIndex}: sobran prendas (un solo pantalón y un solo par de zapatos).`);
      continue;
    }
    const signature = outfitSignature(garments.map((g) => g.code));
    if (ctx.banned.has(signature)) {
      problems.push(`Día ${dayIndex}: ${signature} ya se usó en un viaje anterior.`);
      continue;
    }
    if (seen.has(signature)) {
      problems.push(`Día ${dayIndex}: ${signature} repite otra pinta de este viaje.`);
      continue;
    }
    seen.add(signature);
    days.push({ dayIndex, garments, signature, why: d.por_que.trim() || null });
  }
  return { days, problems };
}

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (d: Date) =>
  `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;

export interface TripForPrompt {
  destination: string;
  climate: string;
  rain: boolean;
  notes: string | null;
  days: { dayIndex: number; date: Date; occasion: string }[];
}

/** Instrucción del viaje (va después de los bloques cacheados). */
export function planInstruction(
  trip: TripForPrompt,
  banned: Set<string>,
  opts: { only?: number[]; keep?: string[]; problems?: string[] } = {},
): string {
  const climate = TRIP_CLIMATE_LABELS[trip.climate as TripClimate] ?? trip.climate;
  const lines = [
    "VIAJE",
    `Destino: ${trip.destination}`,
    `Clima: ${climate.toLowerCase()}${trip.rain ? ", con lluvia" : ", sin lluvia esperada"}`,
    ...(trip.notes ? [`Notas de la persona: ${trip.notes}`] : []),
    "Días:",
    ...trip.days.map(
      (d) =>
        `${d.dayIndex} (${shortDate(d.date)}): ${TRIP_OCCASION_LABELS[d.occasion as TripOccasion] ?? d.occasion}`,
    ),
    "",
    "NO REPETIR (ninguna pinta puede tener exactamente estas prendas):",
    ...(banned.size > 0 ? [...banned].sort() : ["(ninguna)"]),
  ];
  if (opts.only) {
    lines.push(
      "",
      `Cambia solo la pinta del día ${opts.only.join(", ")}: devuelve únicamente ese día en "dias".`,
      ...(opts.keep && opts.keep.length > 0
        ? [
            `El resto del viaje se queda igual (${opts.keep.join(" · ")}); reusa esas prendas si sirve.`,
          ]
        : []),
    );
  } else {
    lines.push("", `Devuelve los ${trip.days.length} días en "dias", con "dia" = número del día.`);
  }
  if (opts.problems && opts.problems.length > 0) {
    lines.push("", "Tu propuesta anterior tenía estos problemas; corrígelos:", ...opts.problems);
  }
  return lines.join("\n");
}

const LAYER: Record<GarmentCategory, number> = {
  TOP: 0,
  BOTTOM: 0,
  DRESS: 0,
  OUTERWEAR: 1,
  SHOES: 2,
  ACCESSORY: 3,
};

const OUTFIT_OCCASION: Record<string, Prisma.OutfitCreateInput["occasion"]> = {
  CLIENTES: "CLIENTES",
  EVENTO: "EVENTO",
  SALIDA: "SALIDA",
  CASUAL: "CASUAL",
  DEPORTE: "DEPORTE",
};

/** Pinta guardada (Outfit) para esta firma; si ya existía (favorita, otro viaje) se reusa. */
async function saveOutfit(
  db: PrismaClient,
  userId: string,
  day: PlannedDay,
  occasion: string,
  climate: string,
): Promise<string> {
  const existing = await db.outfit.findUnique({
    where: { userId_signature: { userId, signature: day.signature } },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await db.outfit.create({
    data: {
      userId,
      origin: "AI",
      signature: day.signature,
      explanation: day.why,
      occasion: OUTFIT_OCCASION[occasion] ?? null,
      weather: climate.toLowerCase(),
      items: {
        create: day.garments.map((g) => ({ garmentId: g.id, layer: LAYER[g.category] })),
      },
    },
    select: { id: true },
  });
  return created.id;
}

/** Firmas de las pintas de los últimos viajes (antes de este). */
async function bannedFromPreviousTrips(
  db: PrismaClient,
  userId: string,
  tripId: string,
  createdAt: Date,
): Promise<Set<string>> {
  const prev = await db.trip.findMany({
    where: { userId, id: { not: tripId }, createdAt: { lt: createdAt } },
    orderBy: { createdAt: "desc" },
    take: NO_REPEAT_TRIPS,
    select: { days: { select: { outfit: { select: { signature: true } } } } },
  });
  return new Set(
    prev.flatMap((t) => t.days.flatMap((d) => (d.outfit ? [d.outfit.signature] : []))),
  );
}

export interface PlanDeps {
  db: PrismaClient;
  ai: () => AiDeps;
}

/**
 * Arma (o rehace) las pintas de un viaje. Con `only`, cambia solo esos días y deja el resto.
 * La IA puede proponer algo inválido: se le devuelven los problemas una vez para que corrija.
 */
export async function planTrip(
  deps: PlanDeps,
  tripId: string,
  only?: number[],
): Promise<{ planned: number; empty: number }> {
  const { db } = deps;
  const trip = await db.trip.findUnique({
    where: { id: tripId },
    include: {
      days: {
        orderBy: { dayIndex: "asc" },
        include: { outfit: { select: { signature: true } } },
      },
    },
  });
  if (!trip) return { planned: 0, empty: 0 }; // se borró mientras esperaba en la cola
  if (!only) {
    await db.trip.update({
      where: { id: tripId },
      data: { planStatus: "PROCESSING", planError: null },
    });
  }

  const ctx = await buildContext(db, trip.userId);
  const rows = await db.garment.findMany({
    where: { userId: trip.userId, status: "ACTIVE", code: { not: null } },
    select: { id: true, code: true, category: true },
  });
  const inventory = new Map(
    rows.flatMap((g) => (g.code && g.category ? [[g.code, g as PlanGarment] as const] : [])),
  );

  const banned = await bannedFromPreviousTrips(db, trip.userId, trip.id, trip.createdAt);
  const target = only ?? trip.days.map((d) => d.dayIndex);
  const keep = trip.days
    .filter((d) => !target.includes(d.dayIndex) && d.outfit)
    .map((d) => d.outfit!.signature);
  // Al cambiar un día: tampoco puede repetir otro día del viaje ni la pinta que se está cambiando.
  if (only) {
    for (const s of keep) banned.add(s);
    for (const d of trip.days)
      if (target.includes(d.dayIndex) && d.outfit) banned.add(d.outfit.signature);
  }

  let problems: string[] = [];
  let validated: { days: PlannedDay[]; result: PlanResult } | null = null;
  for (let attempt = 0; attempt < 2 && !validated; attempt++) {
    let result: PlanResult;
    try {
      result = await runStructured(deps.ai(), {
        task: "plan_trip",
        promptVersion: PLAN_TRIP_VERSION,
        userId: trip.userId,
        system: PLAN_TRIP_SYSTEM,
        contextBlocks: ctx.blocks,
        instruction: planInstruction(trip, banned, { only, keep, problems }),
        schema: PlanResultSchema,
        effort: "medium",
        maxTokens: 6000,
      });
    } catch (err) {
      if (err instanceof AiRefusalError || err instanceof AiQuotaError)
        throw new PermanentJobError(err.message);
      throw err;
    }
    const v = validatePlan(result, { dayIndexes: target, inventory, banned });
    if (v.problems.length === 0) validated = { days: v.days, result };
    problems = v.problems;
  }
  if (!validated) throw new Error(`plan inválido: ${problems.join(" ")}`);

  const occasionOf = new Map(trip.days.map((d) => [d.dayIndex, d.occasion]));
  for (const day of validated.days) {
    const outfitId =
      day.garments.length > 0
        ? await saveOutfit(db, trip.userId, day, occasionOf.get(day.dayIndex)!, trip.climate)
        : null;
    await db.tripDay.update({
      where: { tripId_dayIndex: { tripId, dayIndex: day.dayIndex } },
      data: { outfitId, why: day.why },
    });
  }
  await db.trip.update({
    where: { id: tripId },
    data: only
      ? {}
      : {
          planStatus: "READY",
          planNote: validated.result.nota_maleta.trim() || null,
          gaps: validated.result.faltantes.map((f) => f.trim()).filter(Boolean),
        },
  });
  const empty = validated.days.filter((d) => d.garments.length === 0).length;
  return { planned: validated.days.length - empty, empty };
}

/** El trabajo se rindió: el viaje queda en ERROR con un mensaje para la persona. */
export async function giveUpPlan(db: PrismaClient, tripId: string, reason?: string): Promise<void> {
  await db.trip.updateMany({
    where: { id: tripId, planStatus: { not: "READY" } },
    data: {
      planStatus: "ERROR",
      planError: reason ?? "No se pudo armar el plan. Intenta de nuevo en un rato.",
    },
  });
}

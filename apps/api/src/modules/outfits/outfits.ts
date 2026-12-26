import type { Occasion, OutfitOrigin, PrismaClient } from "@prisma/client";
import { outfitSignature, type GarmentCategory } from "@pv/shared";

/** Orden visual de las prendas de una pinta: 0 base, 1 capa, 2 zapatos, 3 accesorios. */
export const LAYER: Record<GarmentCategory, number> = {
  TOP: 0,
  BOTTOM: 0,
  DRESS: 0,
  OUTERWEAR: 1,
  SHOES: 2,
  ACCESSORY: 3,
};

export interface OutfitGarment {
  id: string;
  code: string;
  category: GarmentCategory;
}

/**
 * Pinta (Outfit) con estas prendas. Se identifica por la firma (códigos ordenados): si ya
 * existía (favorita, viaje, otra evaluación) se reutiliza tal cual.
 */
export async function ensureOutfit(
  db: PrismaClient,
  userId: string,
  garments: OutfitGarment[],
  data: {
    origin: OutfitOrigin;
    explanation?: string | null;
    occasion?: Occasion | null;
    weather?: string | null;
  },
): Promise<{ id: string; signature: string; created: boolean }> {
  const signature = outfitSignature(garments.map((g) => g.code));
  const existing = await db.outfit.findUnique({
    where: { userId_signature: { userId, signature } },
    select: { id: true },
  });
  if (existing) return { id: existing.id, signature, created: false };
  try {
    const created = await db.outfit.create({
      data: {
        userId,
        signature,
        origin: data.origin,
        explanation: data.explanation ?? null,
        occasion: data.occasion ?? null,
        weather: data.weather ?? null,
        items: { create: garments.map((g) => ({ garmentId: g.id, layer: LAYER[g.category] })) },
      },
      select: { id: true },
    });
    return { id: created.id, signature, created: true };
  } catch (err) {
    // Dos peticiones a la vez con la misma firma: gana una y la otra la reutiliza.
    const again = await db.outfit.findUnique({
      where: { userId_signature: { userId, signature } },
      select: { id: true },
    });
    if (again) return { id: again.id, signature, created: false };
    throw err;
  }
}

const COLOMBIA_OFFSET_MS = 5 * 3_600_000;

/** Fecha de hoy en Colombia (medianoche UTC de ese día, para columnas DATE). */
export function colombiaToday(now = new Date()): Date {
  const d = new Date(now.getTime() - COLOMBIA_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Registro de uso (2.11 y Fase 4). Un WearLog por pinta y día (o por prendas sueltas sin
 * pinta). Cada prenda cuenta una sola vez por día aunque salga en dos registros.
 */
export async function recordWear(
  db: PrismaClient,
  userId: string,
  input: {
    outfitId?: string | null;
    garmentIds: string[];
    photoPath?: string | null;
    occasion?: Occasion | null;
    wornOn?: Date;
  },
): Promise<{ wearLogId: string; counted: boolean }> {
  const wornOn = input.wornOn ?? colombiaToday();
  const ids = [...new Set(input.garmentIds)];
  return db.$transaction(async (tx) => {
    if (input.outfitId) {
      const existing = await tx.wearLog.findFirst({
        where: { userId, outfitId: input.outfitId, wornOn },
        select: { id: true },
      });
      if (existing) return { wearLogId: existing.id, counted: false };
    }
    const already = await tx.wearLogItem.findMany({
      where: { garmentId: { in: ids }, wearLog: { userId, wornOn } },
      select: { garmentId: true },
    });
    const done = new Set(already.map((a) => a.garmentId));
    const fresh = ids.filter((id) => !done.has(id));
    const log = await tx.wearLog.create({
      data: {
        userId,
        outfitId: input.outfitId ?? null,
        wornOn,
        photoPath: input.photoPath ?? null,
        occasion: input.occasion ?? null,
        items: { create: ids.map((garmentId) => ({ garmentId })) },
      },
      select: { id: true },
    });
    if (fresh.length > 0) {
      await tx.garment.updateMany({
        where: { userId, id: { in: fresh } },
        data: { wearCount: { increment: 1 } },
      });
      // lastWornAt nunca retrocede (registrar ayer no pisa un uso de hoy).
      await tx.garment.updateMany({
        where: {
          userId,
          id: { in: fresh },
          OR: [{ lastWornAt: null }, { lastWornAt: { lt: wornOn } }],
        },
        data: { lastWornAt: wornOn },
      });
    }
    return { wearLogId: log.id, counted: fresh.length > 0 };
  });
}

/**
 * Deshacer un registro: borra el WearLog y recalcula usos y último uso de sus prendas a partir
 * de los registros que quedan (así nunca queda descuadrado).
 */
export async function undoWear(db: PrismaClient, userId: string, wearLogId: string) {
  return db.$transaction(async (tx) => {
    const log = await tx.wearLog.findFirst({
      where: { id: wearLogId, userId },
      select: { id: true, items: { select: { garmentId: true } } },
    });
    if (!log) return false;
    await tx.wearLog.delete({ where: { id: log.id } });
    for (const { garmentId } of log.items) {
      const days = await tx.wearLog.findMany({
        where: { userId, items: { some: { garmentId } } },
        select: { wornOn: true },
        distinct: ["wornOn"],
        orderBy: { wornOn: "desc" },
      });
      await tx.garment.updateMany({
        where: { id: garmentId, userId },
        data: { wearCount: days.length, lastWornAt: days[0]?.wornOn ?? null },
      });
    }
    return true;
  });
}

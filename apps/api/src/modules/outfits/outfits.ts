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
 * "Me lo puse hoy" (adelanto mínimo de la Fase 4): un WearLog por pinta y día. Repetirlo el
 * mismo día no vuelve a contar el uso de las prendas.
 */
export async function recordWear(
  db: PrismaClient,
  userId: string,
  input: {
    outfitId: string;
    garmentIds: string[];
    photoPath?: string | null;
    occasion?: Occasion | null;
  },
): Promise<{ wearLogId: string; counted: boolean }> {
  const wornOn = colombiaToday();
  return db.$transaction(async (tx) => {
    const existing = await tx.wearLog.findFirst({
      where: { userId, outfitId: input.outfitId, wornOn },
      select: { id: true },
    });
    if (existing) return { wearLogId: existing.id, counted: false };
    const log = await tx.wearLog.create({
      data: {
        userId,
        outfitId: input.outfitId,
        wornOn,
        photoPath: input.photoPath ?? null,
        occasion: input.occasion ?? null,
        items: { create: input.garmentIds.map((garmentId) => ({ garmentId })) },
      },
      select: { id: true },
    });
    await tx.garment.updateMany({
      where: { userId, id: { in: input.garmentIds } },
      data: { wearCount: { increment: 1 }, lastWornAt: wornOn },
    });
    return { wearLogId: log.id, counted: true };
  });
}

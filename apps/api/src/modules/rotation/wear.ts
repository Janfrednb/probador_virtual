import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { OCCASIONS, isOwnedStoragePath, type GarmentCategory } from "@pv/shared";
import { badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { withThumbs } from "./urls.ts";
import { LAYER, colombiaToday, ensureOutfit, recordWear, undoWear } from "../outfits/outfits.ts";
import { dayIndexOf } from "../week/plan.ts";

const DAY = 86_400_000;

export const CheckInSchema = z
  .object({
    /** Una pinta ya guardada (plan de la semana, me gustaron, recientes)… */
    outfitId: z.uuid().optional(),
    /** …o las prendas sueltas que se puso. */
    garmentIds: z.array(z.uuid()).min(1).max(10).optional(),
    occasion: z.enum(OCCASIONS).optional(),
    photoPath: z.string().max(200).optional(),
    /** Hoy por defecto; se puede registrar ayer o antier si se olvidó. */
    daysAgo: z.number().int().min(0).max(2).optional(),
  })
  .strict()
  .refine((b) => !!b.outfitId !== !!b.garmentIds, "Envía outfitId o garmentIds");

const isComplete = (cats: (GarmentCategory | null)[]) =>
  (cats.includes("TOP") && cats.includes("BOTTOM")) || cats.includes("DRESS");

/**
 * POST /v1/wear → registra lo que se puso. Si las prendas forman una pinta completa, queda
 * guardada como pinta (MANUAL). Cierra las alertas de esas prendas (ya se usaron).
 */
export async function checkIn(db: PrismaClient, userId: string, raw: unknown) {
  const parsed = CheckInSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Registro inválido");
  const b = parsed.data;
  if (b.photoPath && !isOwnedStoragePath(b.photoPath, userId, "evaluations"))
    throw badRequest("La foto no pertenece a tu cuenta");

  let outfitId: string | null = null;
  let garments: { id: string; code: string | null; category: GarmentCategory | null }[];
  if (b.outfitId) {
    const o = await db.outfit.findFirst({
      where: { id: b.outfitId, userId },
      select: {
        id: true,
        items: { select: { garment: { select: { id: true, code: true, category: true } } } },
      },
    });
    if (!o) throw notFound("Pinta no encontrada");
    outfitId = o.id;
    garments = o.items.map((i) => i.garment);
  } else {
    garments = await db.garment.findMany({
      where: { userId, id: { in: b.garmentIds! }, code: { not: null } },
      select: { id: true, code: true, category: true },
    });
    if (garments.length !== new Set(b.garmentIds).size) throw badRequest("Alguna prenda no existe");
    if (isComplete(garments.map((g) => g.category)))
      outfitId = (
        await ensureOutfit(
          db,
          userId,
          garments.map((g) => ({ id: g.id, code: g.code!, category: g.category! })),
          { origin: "MANUAL", occasion: b.occasion ?? null },
        )
      ).id;
  }
  const wornOn = new Date(colombiaToday().getTime() - (b.daysAgo ?? 0) * DAY);
  const r = await recordWear(db, userId, {
    outfitId,
    garmentIds: garments.map((g) => g.id),
    photoPath: b.photoPath ?? null,
    occasion: b.occasion ?? null,
    wornOn,
  });
  await db.alert.updateMany({
    where: {
      userId,
      garmentId: { in: garments.map((g) => g.id) },
      status: { in: ["OPEN", "SNOOZED"] },
    },
    data: { status: "RESOLVED", resolution: "usada" },
  });
  return { wearLogId: r.wearLogId, counted: r.counted, outfitId };
}

/** DELETE /v1/wear/:id → deshace un registro (recalcula usos). */
export async function deleteWear(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success || !(await undoWear(db, userId, id))) throw notFound();
}

const GARMENT = {
  id: true,
  code: true,
  name: true,
  category: true,
  subcategory: true,
  primaryColor: true,
  photoPath: true,
  cutoutPath: true,
} as const;

/**
 * GET /v1/wear/today → lo de hoy y sugerencias para registrar en un toque: la pinta del plan
 * semanal de hoy, las que le gustaron y las últimas que usó.
 */
export async function todayView(db: PrismaClient, storage: StorageClient, userId: string) {
  const today = colombiaToday();
  const monday = new Date(today.getTime() - (dayIndexOf(today) - 1) * DAY);
  const [logs, planDay, liked, recent] = await Promise.all([
    db.wearLog.findMany({
      where: { userId, wornOn: { gte: new Date(today.getTime() - 2 * DAY) } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        wornOn: true,
        outfitId: true,
        items: { select: { garment: { select: GARMENT } } },
      },
    }),
    db.weeklyPlanDay.findFirst({
      where: { date: today, plan: { userId, weekStart: monday }, outfitId: { not: null } },
      select: { outfitId: true },
    }),
    db.matchCard.findMany({
      where: { userId, action: "LIKE", outfit: { isFavorite: true } },
      orderBy: { swipedAt: "desc" },
      take: 12,
      select: { outfitId: true },
    }),
    db.wearLog.findMany({
      where: { userId, outfitId: { not: null }, wornOn: { lt: today } },
      orderBy: { wornOn: "desc" },
      take: 12,
      select: { outfitId: true },
    }),
  ]);
  const ids = [
    ...new Set([
      ...(planDay?.outfitId ? [planDay.outfitId] : []),
      ...liked.map((l) => l.outfitId),
      ...recent.map((r) => r.outfitId!),
    ]),
  ];
  const outfits = await db.outfit.findMany({
    where: { id: { in: ids }, userId },
    select: {
      id: true,
      name: true,
      items: { select: { garment: { select: { ...GARMENT, status: true } } } },
    },
  });
  // Solo pintas con todas sus prendas aún en el clóset.
  const usable = outfits.filter((o) =>
    o.items.every((i) => i.garment.status === "ACTIVE" || i.garment.status === "TO_FIX"),
  );
  const all = [
    ...usable.flatMap((o) => o.items.map((i) => i.garment)),
    ...logs.flatMap((l) => l.items.map((i) => i.garment)),
  ];
  const signed = new Map(
    (await withThumbs(storage, [...new Map(all.map((g) => [g.id, g])).values()])).map((g) => [
      g.id,
      g,
    ]),
  );
  const view = (gs: { id: string; category: GarmentCategory | null }[]) =>
    gs
      .map((g) => signed.get(g.id)!)
      .sort((a, b) => (LAYER[a.category!] ?? 9) - (LAYER[b.category!] ?? 9));
  const byId = new Map(usable.map((o) => [o.id, o]));
  const outfitView = (id: string) => {
    const o = byId.get(id);
    return o ? { id: o.id, name: o.name, garments: view(o.items.map((i) => i.garment)) } : null;
  };
  const todayIso = today.toISOString().slice(0, 10);
  return {
    today: todayIso,
    logs: logs.map((l) => ({
      id: l.id,
      daysAgo: Math.round((today.getTime() - l.wornOn.getTime()) / DAY),
      outfitId: l.outfitId,
      garments: view(l.items.map((i) => i.garment)),
    })),
    planned: planDay?.outfitId ? outfitView(planDay.outfitId) : null,
    liked: liked.flatMap((l) => outfitView(l.outfitId) ?? []).slice(0, 6),
    recent: [...new Set(recent.map((r) => r.outfitId!))]
      .flatMap((id) => outfitView(id) ?? [])
      .slice(0, 6),
  };
}

import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { withThumbs } from "./urls.ts";
import { analysisOf } from "./analyze.ts";
import {
  SNOOZE_DAYS,
  TRY_GRACE_DAYS,
  costPerUse,
  idleDays,
  planAlerts,
  type AlertKind,
  type ExistingAlert,
} from "./logic.ts";

const DAY = 86_400_000;
/** Con qué frecuencia se revisan las prendas de cada persona. */
export const CHECK_EVERY_MS = 12 * 3_600_000;

/** Revisa las prendas activas de una persona y crea o cierra alertas (30 y 90 días). */
export async function refreshAlerts(db: PrismaClient, userId: string, now = new Date()) {
  const garments = await db.garment.findMany({
    where: { userId, status: "ACTIVE", code: { not: null } },
    select: { id: true, lastWornAt: true, statusChangedAt: true, createdAt: true },
  });
  const existing = (await db.alert.findMany({
    where: {
      userId,
      OR: [{ status: { in: ["OPEN", "SNOOZED"] } }, { snoozedTo: { gt: now } }],
    },
    select: { id: true, garmentId: true, type: true, status: true, snoozedTo: true },
  })) as ExistingAlert[];
  // Prendas que ya no están activas (vendidas, para arreglar…): sus alertas se cierran.
  const active = new Set(garments.map((g) => g.id));
  const orphan = existing.filter(
    (a) => !active.has(a.garmentId) && (a.status === "OPEN" || a.status === "SNOOZED"),
  );
  const plan = planAlerts(
    garments.map((g) => ({ id: g.id, idle: idleDays(g, now) })),
    existing.filter((a) => active.has(a.garmentId)),
    now,
  );
  for (const r of [...plan.resolve, ...orphan.map((a) => ({ id: a.id, why: "fuera" }))])
    await db.alert.update({ where: { id: r.id }, data: { status: "RESOLVED", resolution: r.why } });
  if (plan.create.length > 0)
    await db.alert.createMany({
      data: plan.create.map((c) => ({ userId, garmentId: c.garmentId, type: c.type })),
      skipDuplicates: true, // índice único parcial: una OPEN por prenda y tipo
    });
  await db.user.update({ where: { id: userId }, data: { alertsCheckedAt: now } });
  return { created: plan.create.length, resolved: plan.resolve.length + orphan.length };
}

/** Cron: revisa a quienes no se revisó en CHECK_EVERY_MS (el servicio gratis se duerme: también se revisa al abrir). */
export async function sweepAlerts(db: PrismaClient, now = new Date()) {
  const users = await db.user.findMany({
    where: {
      onboardedAt: { not: null },
      OR: [
        { alertsCheckedAt: null },
        { alertsCheckedAt: { lt: new Date(now.getTime() - CHECK_EVERY_MS) } },
      ],
    },
    select: { id: true },
    take: 200,
  });
  for (const u of users) await refreshAlerts(db, u.id, now).catch(console.error);
  return users.length;
}

/** GET /v1/rotation → alertas abiertas con su prenda (revisa antes si toca). */
export async function listAlerts(db: PrismaClient, storage: StorageClient, userId: string) {
  const now = new Date();
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { alertsCheckedAt: true },
  });
  if (!user.alertsCheckedAt || now.getTime() - user.alertsCheckedAt.getTime() > CHECK_EVERY_MS)
    await refreshAlerts(db, userId, now);
  const alerts = await db.alert.findMany({
    where: { userId, status: "OPEN" },
    orderBy: [{ type: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      type: true,
      createdAt: true,
      garmentId: true,
    },
  });
  const garments = await db.garment.findMany({
    where: { id: { in: alerts.map((a) => a.garmentId) }, userId },
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      subcategory: true,
      primaryColor: true,
      photoPath: true,
      cutoutPath: true,
      lastWornAt: true,
      statusChangedAt: true,
      createdAt: true,
      wearCount: true,
      priceCop: true,
      analysis: true,
      analysisStatus: true,
    },
  });
  const signed = new Map((await withThumbs(storage, garments)).map((g) => [g.id, g]));
  return {
    alerts: alerts.flatMap((a) => {
      const g = signed.get(a.garmentId);
      if (!g) return [];
      const { analysis, lastWornAt, statusChangedAt, createdAt, ...rest } = g;
      return [
        {
          id: a.id,
          type: a.type as AlertKind,
          garment: {
            ...rest,
            lastWornAt,
            idleDays: idleDays({ lastWornAt, statusChangedAt, createdAt }, now),
            costPerUse: costPerUse(g.priceCop, g.wearCount),
            analysis: analysisOf(analysis),
          },
        },
      ];
    }),
  };
}

export const ALERT_ACTIONS = ["snooze", "probar", "arreglar", "vender", "regalar"] as const;

/**
 * POST /v1/rotation/:id { action } →
 * - snooze: pausa 30 días;
 * - probar: se cierra y no vuelve a avisar en 21 días;
 * - arreglar / vender / regalar: la prenda pasa a "para arreglar / vender / regalar".
 */
export async function actOnAlert(db: PrismaClient, userId: string, id: string, raw: unknown) {
  const body = z
    .object({ action: z.enum(ALERT_ACTIONS) })
    .strict()
    .safeParse(raw);
  if (!body.success) throw badRequest("Acción inválida");
  if (!z.uuid().safeParse(id).success) throw notFound();
  const alert = await db.alert.findFirst({
    where: { id, userId },
    select: { id: true, garmentId: true, status: true },
  });
  if (!alert) throw notFound();
  const now = new Date();
  const { action } = body.data;
  if (action === "snooze") {
    await db.alert.update({
      where: { id },
      data: { status: "SNOOZED", snoozedTo: new Date(now.getTime() + SNOOZE_DAYS * DAY) },
    });
    return { ok: true };
  }
  await db.alert.update({
    where: { id },
    data: {
      status: "RESOLVED",
      resolution: action,
      ...(action === "probar" ? { snoozedTo: new Date(now.getTime() + TRY_GRACE_DAYS * DAY) } : {}),
    },
  });
  const status =
    action === "arreglar"
      ? "TO_FIX"
      : action === "vender"
        ? "TO_SELL"
        : action === "regalar"
          ? "TO_GIVE"
          : null;
  if (status) {
    await db.garment.update({
      where: { id: alert.garmentId },
      data: { status, statusChangedAt: now },
    });
    // Las otras alertas de esa prenda ya no aplican.
    await db.alert.updateMany({
      where: { garmentId: alert.garmentId, status: { in: ["OPEN", "SNOOZED"] } },
      data: { status: "RESOLVED", resolution: action },
    });
  }
  return { ok: true, status };
}

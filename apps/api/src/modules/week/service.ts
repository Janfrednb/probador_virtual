import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { CreateWeekSchema, GARMENT_CATEGORIES } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { withUrls } from "../garments/service.ts";
import { enqueue } from "../jobs/queue.ts";
import { closetGap } from "../matches/candidates.ts";
import { loadMatchGarments } from "../matches/generate.ts";
import { WEEK_PLAN_JOB, WEEK_SWAP_JOB, dayIndexOf } from "./plan.ts";

const DAY_MS = 86_400_000;

/**
 * POST /v1/weeks { weekStart, days[7] } → crea (o rehace) el plan de esa semana y lo encola.
 * Una semana por persona y lunes: volver a pedirla reemplaza los días.
 */
export async function createWeek(db: PrismaClient, userId: string, raw: unknown) {
  const parsed = CreateWeekSchema.safeParse(raw);
  if (!parsed.success)
    throw badRequest(parsed.error.issues[0]?.message ?? "Revisa los días de la semana");
  const gap = closetGap(await loadMatchGarments(db, userId));
  if (gap) throw new HttpError(409, "closet_too_small", gap);

  const start = new Date(`${parsed.data.weekStart}T00:00:00.000Z`);
  const days = parsed.data.days.map((occasion, i) => ({
    date: new Date(start.getTime() + i * DAY_MS),
    occasion,
  }));
  const plan = await db.$transaction(async (tx) => {
    const existing = await tx.weeklyPlan.findUnique({
      where: { userId_weekStart: { userId, weekStart: start } },
      select: { id: true },
    });
    if (existing) await tx.weeklyPlan.delete({ where: { id: existing.id } });
    return tx.weeklyPlan.create({
      data: { userId, weekStart: start, days: { create: days } },
      select: { id: true },
    });
  });
  await enqueue(db, {
    type: WEEK_PLAN_JOB,
    key: `${WEEK_PLAN_JOB}:${plan.id}`,
    payload: { planId: plan.id },
    userId,
  });
  return getWeekById(db, null, userId, plan.id);
}

const DAY_SELECT = {
  orderBy: { date: "asc" },
  select: {
    date: true,
    occasion: true,
    why: true,
    outfit: {
      select: {
        id: true,
        signature: true,
        items: {
          select: {
            garment: {
              select: {
                id: true,
                code: true,
                name: true,
                category: true,
                subcategory: true,
                primaryColor: true,
                status: true,
                photoPath: true,
                cutoutPath: true,
              },
            },
          },
        },
      },
    },
  },
} as const;

/** Detalle de una semana con las prendas de cada día (URLs firmadas si hay storage). */
async function getWeekById(
  db: PrismaClient,
  storage: StorageClient | null,
  userId: string,
  id: string,
) {
  const plan = await db.weeklyPlan.findFirst({
    where: { id, userId },
    select: {
      id: true,
      weekStart: true,
      planStatus: true,
      planError: true,
      planNote: true,
      days: DAY_SELECT,
    },
  });
  if (!plan) throw notFound();
  const unique = new Map(
    plan.days.flatMap((d) => d.outfit?.items.map((i) => [i.garment.id, i.garment] as const) ?? []),
  );
  const signed = storage
    ? new Map(
        (await withUrls(storage, [...unique.values()], { full: false })).map((g) => [g.id, g]),
      )
    : null;
  const order = (c: string | null) =>
    GARMENT_CATEGORIES.indexOf(c as (typeof GARMENT_CATEGORIES)[number]);
  const swapping = await db.job.findMany({
    where: { userId, type: WEEK_SWAP_JOB, status: { in: ["PENDING", "PROCESSING"] } },
    select: { payload: true },
  });
  const swappingDays = new Set(
    swapping.flatMap((j) => {
      const p = j.payload as { planId?: string; dayIndex?: number };
      return p.planId === plan.id && p.dayIndex ? [p.dayIndex] : [];
    }),
  );
  return {
    id: plan.id,
    weekStart: plan.weekStart,
    planStatus: plan.planStatus,
    planError: plan.planError,
    planNote: plan.planNote,
    days: plan.days.map((d) => ({
      dayIndex: dayIndexOf(d.date),
      date: d.date,
      occasion: d.occasion,
      why: d.why,
      swapping: swappingDays.has(dayIndexOf(d.date)),
      outfit: d.outfit
        ? {
            id: d.outfit.id,
            garments: d.outfit.items
              .map((i) => {
                const s = signed?.get(i.garment.id);
                return {
                  id: i.garment.id,
                  code: i.garment.code,
                  name: i.garment.name,
                  category: i.garment.category,
                  subcategory: i.garment.subcategory,
                  primaryColor: i.garment.primaryColor,
                  thumbUrl: s?.thumbUrl ?? s?.photoUrl ?? null,
                  cutoutUrl: s?.cutoutUrl ?? null,
                };
              })
              .sort((a, b) => order(a.category) - order(b.category)),
          }
        : null,
    })),
  };
}

/** GET /v1/weeks?start=YYYY-MM-DD → la semana de ese lunes (o null si no se ha armado). */
export async function getWeek(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  start: unknown,
) {
  const s = z.iso.date().safeParse(start);
  if (!s.success) throw badRequest("start=YYYY-MM-DD");
  const plan = await db.weeklyPlan.findUnique({
    where: { userId_weekStart: { userId, weekStart: new Date(`${s.data}T00:00:00.000Z`) } },
    select: { id: true },
  });
  return { week: plan ? await getWeekById(db, storage, userId, plan.id) : null };
}

/** POST /v1/weeks/:id/days/:day/swap → otra pinta para ese día (1 = lunes … 7 = domingo). */
export async function swapWeekDay(db: PrismaClient, userId: string, id: string, rawDay: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const plan = await db.weeklyPlan.findFirst({
    where: { id, userId },
    select: { id: true, planStatus: true },
  });
  if (!plan) throw notFound();
  const day = Number(rawDay);
  if (!Number.isInteger(day) || day < 1 || day > 7) throw notFound();
  if (plan.planStatus !== "READY")
    throw new HttpError(409, "plan_not_ready", "La semana aún se está armando");
  const job = await enqueue(db, {
    type: WEEK_SWAP_JOB,
    key: `${WEEK_SWAP_JOB}:${id}:${day}`,
    payload: { planId: id, dayIndex: day },
    userId,
  });
  return { jobId: job.id };
}

export async function deleteWeek(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const r = await db.weeklyPlan.deleteMany({ where: { id, userId } });
  if (r.count === 0) throw notFound();
}

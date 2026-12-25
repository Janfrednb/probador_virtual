import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { CreateTripSchema, GARMENT_CATEGORIES, MAX_TRIP_DAYS } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { withUrls } from "../garments/service.ts";
import { enqueue } from "../jobs/queue.ts";
import { assertAiQuota } from "../ai/usage.ts";
import { TRIP_PLAN_JOB, TRIP_SWAP_JOB } from "./plan.ts";

const DAY_MS = 86_400_000;

/** Crea el viaje con sus días y encola el plan. */
export async function createTrip(db: PrismaClient, userId: string, raw: unknown) {
  const parsed = CreateTripSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("Revisa los datos del viaje");
  const input = parsed.data;

  // Sin base suficiente la IA no puede armar nada: mejor decirlo antes de gastar.
  const counts = await db.garment.groupBy({
    by: ["category"],
    where: { userId, status: "ACTIVE", code: { not: null } },
    _count: true,
  });
  const n = (c: string) => counts.find((x) => x.category === c)?._count ?? 0;
  if (!(n("TOP") > 0 && n("BOTTOM") > 0) && n("DRESS") === 0) {
    throw new HttpError(
      409,
      "closet_too_small",
      "Primero sube al clóset al menos una parte de arriba y una de abajo (o un vestido).",
    );
  }

  await assertAiQuota(db, userId);

  const start = new Date(`${input.startDate}T00:00:00.000Z`);
  const trip = await db.trip.create({
    data: {
      userId,
      destination: input.destination,
      startDate: start,
      climate: input.climate,
      rain: input.rain,
      notes: input.notes,
      days: {
        create: input.days.map((occasion, i) => ({
          dayIndex: i + 1,
          date: new Date(start.getTime() + i * DAY_MS),
          occasion,
        })),
      },
    },
  });
  await enqueue(db, {
    type: TRIP_PLAN_JOB,
    key: `${TRIP_PLAN_JOB}:${trip.id}`,
    payload: { tripId: trip.id },
    userId,
  });
  return trip;
}

async function ownTrip(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const trip = await db.trip.findFirst({
    where: { id, userId },
    select: { id: true, planStatus: true },
  });
  if (!trip) throw notFound();
  return trip;
}

/** Lista de viajes, el más reciente primero. */
export async function listTrips(db: PrismaClient, userId: string) {
  const trips = await db.trip.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      destination: true,
      startDate: true,
      planStatus: true,
      _count: { select: { days: true } },
    },
  });
  return trips.map(({ _count, ...t }) => ({ ...t, dayCount: _count.days }));
}

/** Detalle: días con su pinta y la maleta (prendas únicas, con el check de empacado). */
export async function getTrip(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  await ownTrip(db, userId, id);
  const trip = await db.trip.findUniqueOrThrow({
    where: { id },
    include: {
      days: {
        orderBy: { dayIndex: "asc" },
        include: {
          outfit: {
            select: {
              id: true,
              signature: true,
              items: {
                orderBy: { layer: "asc" },
                select: {
                  garment: {
                    select: {
                      id: true,
                      code: true,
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
      },
    },
  });

  type TripGarment = NonNullable<(typeof trip.days)[number]["outfit"]>["items"][number]["garment"];
  const unique = new Map<string, TripGarment>();
  for (const d of trip.days)
    for (const it of d.outfit?.items ?? []) unique.set(it.garment.id, it.garment);
  const signed = new Map(
    (await withUrls(storage, [...unique.values()], { full: false })).map((g) => [g.id, g]),
  );

  const packed = new Set(trip.packedGarmentIds);
  const uses = new Map<string, number>();
  for (const d of trip.days)
    for (const it of d.outfit?.items ?? [])
      uses.set(it.garment.id, (uses.get(it.garment.id) ?? 0) + 1);

  const order = (c: string | null) =>
    GARMENT_CATEGORIES.indexOf(c as (typeof GARMENT_CATEGORIES)[number]);
  const packing = [...signed.values()]
    .map((g) => ({ ...g, packed: packed.has(g.id), uses: uses.get(g.id) ?? 0 }))
    .sort(
      (a, b) =>
        order(a.category) - order(b.category) ||
        (a.code ?? "").localeCompare(b.code ?? "", "es", { numeric: true }),
    );

  return {
    id: trip.id,
    destination: trip.destination,
    startDate: trip.startDate,
    climate: trip.climate,
    rain: trip.rain,
    notes: trip.notes,
    planStatus: trip.planStatus,
    planError: trip.planError,
    planNote: trip.planNote,
    gaps: trip.gaps,
    days: trip.days.map((d) => ({
      dayIndex: d.dayIndex,
      date: d.date,
      occasion: d.occasion,
      why: d.why,
      outfit: d.outfit
        ? {
            id: d.outfit.id,
            signature: d.outfit.signature,
            // Arriba, abajo, vestido, capa, zapatos, accesorios.
            garments: d.outfit.items
              .map((it) => signed.get(it.garment.id)!)
              .sort((a, b) => order(a.category) - order(b.category)),
          }
        : null,
    })),
    packing,
  };
}

/** Marca o desmarca una prenda como empacada. */
export async function setPacked(db: PrismaClient, userId: string, id: string, raw: unknown) {
  await ownTrip(db, userId, id);
  const body = z.object({ garmentId: z.uuid(), packed: z.boolean() }).strict().safeParse(raw);
  if (!body.success) throw badRequest("garmentId y packed");
  const trip = await db.trip.findUniqueOrThrow({
    where: { id },
    select: { packedGarmentIds: true },
  });
  const set = new Set(trip.packedGarmentIds);
  if (body.data.packed) set.add(body.data.garmentId);
  else set.delete(body.data.garmentId);
  await db.trip.update({ where: { id }, data: { packedGarmentIds: [...set] } });
  return { packedGarmentIds: [...set] };
}

/** Encola el cambio de la pinta de un día. Devuelve el trabajo para seguirlo. */
export async function swapDay(db: PrismaClient, userId: string, id: string, rawDay: string) {
  const trip = await ownTrip(db, userId, id);
  const day = Number(rawDay);
  if (!Number.isInteger(day) || day < 1 || day > MAX_TRIP_DAYS) throw notFound();
  if (trip.planStatus !== "READY")
    throw new HttpError(409, "plan_not_ready", "El plan aún se está armando");
  await assertAiQuota(db, userId);
  const job = await enqueue(db, {
    type: TRIP_SWAP_JOB,
    key: `${TRIP_SWAP_JOB}:${id}:${day}`,
    payload: { tripId: id, dayIndex: day },
    userId,
  });
  return { jobId: job.id };
}

/** Vuelve a armar todo el plan (p. ej. tras un error o después de subir más ropa). */
export async function replan(db: PrismaClient, userId: string, id: string) {
  const trip = await ownTrip(db, userId, id);
  if (trip.planStatus === "PENDING" || trip.planStatus === "PROCESSING") return { queued: false };
  await assertAiQuota(db, userId);
  await db.trip.update({ where: { id }, data: { planStatus: "PENDING", planError: null } });
  await enqueue(db, {
    type: TRIP_PLAN_JOB,
    key: `${TRIP_PLAN_JOB}:${id}`,
    payload: { tripId: id },
    userId,
  });
  return { queued: true };
}

export async function deleteTrip(db: PrismaClient, userId: string, id: string) {
  await ownTrip(db, userId, id);
  await db.trip.delete({ where: { id } });
}

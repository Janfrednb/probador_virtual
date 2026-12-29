import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { HttpError, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { colombiaDayStart, colombiaMonthStart } from "../ai/usage.ts";
import { enqueue, PermanentJobError } from "../jobs/queue.ts";
import { configuredProvider, imageBytes, planSteps, type TryOnProvider } from "./provider.ts";

/**
 * Fase 6 · Virtual try-on: la pinta puesta sobre la foto de cuerpo de la persona.
 * - Apagado por defecto: la persona lo activa (su foto sale hacia el proveedor).
 * - Caché por (pinta, foto, "vton"): una pinta se genera una sola vez por foto.
 * - Pregenera las 3 siguientes tarjetas del probador para que al pasar ya esté lista.
 * - Topes: por día (User.dailyTryOnLimit) y por mes en USD (TRYON_MONTHLY_USD, 15 por defecto).
 * - Si algo falla o se llega al tope, el probador sigue con el collage: nunca bloquea.
 */

export const TRYON_JOB = "tryon.render";
export const PREFETCH = 3;
const KIND = "vton";

export const monthlyCapUsd = (env = process.env) => {
  const n = Number(env.TRYON_MONTHLY_USD);
  return Number.isFinite(n) && n >= 0 && env.TRYON_MONTHLY_USD ? n : 15;
};

export interface TryOnDeps {
  db: PrismaClient;
  storage: StorageClient;
  provider: () => TryOnProvider | null;
}

export const defaultTryOnDeps = (db: PrismaClient, storage: StorageClient): TryOnDeps => ({
  db,
  storage,
  provider: () => configuredProvider(),
});

async function primaryBody(db: PrismaClient, userId: string) {
  return db.bodyPhoto.findFirst({
    where: { userId, type: "BODY_FRONT" },
    orderBy: [{ isPrimary: "desc" }, { takenAt: "desc" }],
    select: { id: true, storagePath: true },
  });
}

async function usage(db: PrismaClient, userId: string, now = new Date()) {
  const [today, month] = await Promise.all([
    db.tryOnImage.count({
      where: { userId, kind: KIND, createdAt: { gte: colombiaDayStart(now) } },
    }),
    db.tryOnImage.aggregate({
      where: { userId, kind: KIND, createdAt: { gte: colombiaMonthStart(now) } },
      _sum: { costUsd: true },
    }),
  ]);
  return { today, monthUsd: Number(month._sum.costUsd ?? 0) };
}

/** GET /v1/tryon/settings */
export async function getSettings(deps: TryOnDeps, userId: string) {
  const [user, body, used] = await Promise.all([
    deps.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { tryOnEnabled: true, dailyTryOnLimit: true },
    }),
    primaryBody(deps.db, userId),
    usage(deps.db, userId),
  ]);
  const provider = deps.provider();
  return {
    available: !!provider,
    provider: provider?.name ?? null,
    enabled: user.tryOnEnabled,
    hasBodyPhoto: !!body,
    dailyLimit: user.dailyTryOnLimit,
    usedToday: used.today,
    monthUsd: Math.round(used.monthUsd * 100) / 100,
    monthCapUsd: monthlyCapUsd(),
    costPerOutfitUsd: provider ? Math.round(provider.costPerCallUsd * 2 * 1000) / 1000 : null,
  };
}

const SettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    dailyLimit: z.number().int().min(0).max(30).optional(),
  })
  .strict();

/** PATCH /v1/tryon/settings { enabled?, dailyLimit? } */
export async function updateSettings(deps: TryOnDeps, userId: string, raw: unknown) {
  const body = SettingsSchema.parse(raw);
  if (body.enabled && !deps.provider())
    throw new HttpError(
      409,
      "tryon_unavailable",
      "El probador con tu foto todavía no está configurado.",
    );
  await deps.db.user.update({
    where: { id: userId },
    data: {
      ...(body.enabled !== undefined && {
        tryOnEnabled: body.enabled,
        tryOnEnabledAt: body.enabled ? new Date() : null,
      }),
      ...(body.dailyLimit !== undefined && { dailyTryOnLimit: body.dailyLimit }),
    },
  });
  return getSettings(deps, userId);
}

type RequestResult =
  | { status: "PENDING" | "PROCESSING" | "READY" | "ERROR"; id: string }
  | { status: "off" | "no_body" | "daily_limit" | "month_limit" | "nothing_to_wear" };

/**
 * Pide el try-on de una pinta (idempotente: si ya existe para esta foto, lo devuelve).
 * `retry` vuelve a intentar uno que falló.
 */
export async function requestTryOn(
  deps: TryOnDeps,
  userId: string,
  outfitId: string,
  opts: { retry?: boolean } = {},
): Promise<RequestResult> {
  const { db } = deps;
  const provider = deps.provider();
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { tryOnEnabled: true, dailyTryOnLimit: true },
  });
  if (!provider || !user.tryOnEnabled) return { status: "off" };
  const body = await primaryBody(db, userId);
  if (!body) return { status: "no_body" };

  const existing = await db.tryOnImage.findUnique({
    where: { outfitId_bodyPhotoId_kind: { outfitId, bodyPhotoId: body.id, kind: KIND } },
  });
  if (existing && !(existing.status === "ERROR" && opts.retry))
    return { status: existing.status, id: existing.id };

  const outfit = await db.outfit.findFirst({
    where: { id: outfitId, userId },
    select: { items: { select: { garment: { select: { id: true, category: true } } } } },
  });
  if (!outfit) throw notFound("Pinta no encontrada");
  const steps = planSteps(outfit.items.map((i) => i.garment)).length;
  if (steps === 0) return { status: "nothing_to_wear" };

  const used = await usage(db, userId);
  if (used.today >= user.dailyTryOnLimit) return { status: "daily_limit" };
  if (used.monthUsd + provider.costPerCallUsd * steps > monthlyCapUsd())
    return { status: "month_limit" };

  const row = existing
    ? await db.tryOnImage.update({
        where: { id: existing.id },
        data: { status: "PENDING", errorMessage: null, createdAt: new Date() },
      })
    : await db.tryOnImage.create({
        data: {
          userId,
          outfitId,
          bodyPhotoId: body.id,
          kind: KIND,
          provider: provider.name,
          status: "PENDING",
        },
      });
  await enqueue(db, {
    type: TRYON_JOB,
    key: `${TRYON_JOB}:${row.id}`,
    payload: { tryOnId: row.id },
    userId,
  });
  return { status: "PENDING", id: row.id };
}

/** Pregenera las próximas tarjetas (sin esperar; los topes y la caché se respetan). */
export async function prefetchTryOns(deps: TryOnDeps, userId: string, outfitIds: string[]) {
  for (const id of outfitIds.slice(0, PREFETCH)) {
    const r = await requestTryOn(deps, userId, id);
    if (r.status === "off" || r.status === "no_body" || r.status.endsWith("_limit")) break;
  }
}

/** Estado y URL firmada del try-on de varias pintas (con la foto de cuerpo actual). */
export async function tryOnViews(deps: TryOnDeps, userId: string, outfitIds: string[]) {
  const out = new Map<string, { status: string; url: string | null }>();
  if (outfitIds.length === 0) return out;
  const body = await primaryBody(deps.db, userId);
  if (!body) return out;
  const rows = await deps.db.tryOnImage.findMany({
    where: { userId, kind: KIND, bodyPhotoId: body.id, outfitId: { in: outfitIds } },
    select: { outfitId: true, status: true, storagePath: true },
  });
  const paths = rows.flatMap((r) => (r.status === "READY" && r.storagePath ? [r.storagePath] : []));
  // URLs cortas: es una imagen del cuerpo de la persona.
  const urls = paths.length ? await deps.storage.createSignedReadUrls(paths, 600) : new Map();
  for (const r of rows)
    out.set(r.outfitId, {
      status: r.status,
      url: r.storagePath ? (urls.get(r.storagePath) ?? null) : null,
    });
  return out;
}

/** GET /v1/tryon/:outfitId */
export async function getTryOn(deps: TryOnDeps, userId: string, outfitId: string) {
  if (!z.uuid().safeParse(outfitId).success) throw notFound();
  const v = (await tryOnViews(deps, userId, [outfitId])).get(outfitId);
  return v ?? { status: "none", url: null };
}

/** POST /v1/tryon/:outfitId { retry? } → pide la imagen (≈ 20-60 s en segundo plano). */
export async function postTryOn(deps: TryOnDeps, userId: string, outfitId: string, raw: unknown) {
  if (!z.uuid().safeParse(outfitId).success) throw notFound();
  const retry = z.object({ retry: z.boolean().default(false) }).parse(raw ?? {}).retry;
  const r = await requestTryOn(deps, userId, outfitId, { retry });
  const messages: Record<string, string> = {
    off: "Activa el probador con tu foto en Mi estilo.",
    no_body: "Primero sube una foto de cuerpo de frente.",
    daily_limit: "Llegaste al tope de imágenes por hoy.",
    month_limit: "Llegaste al tope de gasto del mes para el probador con tu foto.",
    nothing_to_wear: "Esta pinta no tiene prendas que se puedan probar.",
  };
  if (r.status in messages) throw new HttpError(409, `tryon_${r.status}`, messages[r.status]!);
  return getTryOn(deps, userId, outfitId);
}

function garmentImagePath(g: { photoPath: string; cutoutPath: string | null }) {
  return g.cutoutPath ?? g.photoPath;
}

/** Trabajo tryon.render: viste las prendas una por una y guarda el resultado (privado). */
export async function renderTryOn(deps: TryOnDeps, tryOnId: string) {
  const { db, storage } = deps;
  const row = await db.tryOnImage.findUnique({
    where: { id: tryOnId },
    include: {
      bodyPhoto: { select: { storagePath: true } },
      outfit: {
        select: {
          items: {
            select: {
              garment: {
                select: {
                  id: true,
                  category: true,
                  photoPath: true,
                  cutoutPath: true,
                  status: true,
                },
              },
            },
          },
        },
      },
    },
  });
  if (!row || row.status === "READY") return;
  // Ya estaba en curso: el trabajo se cortó (reinicio). No se repite solo para no cobrar dos
  // veces; la persona puede volver a pedirlo.
  if (row.status === "PROCESSING") {
    await db.tryOnImage.update({
      where: { id: row.id },
      data: { status: "ERROR", errorMessage: "Se interrumpió; vuelve a pedirla" },
    });
    throw new PermanentJobError("Try-on interrumpido");
  }
  const provider = deps.provider();
  if (!provider) throw new PermanentJobError("Try-on sin proveedor configurado");
  if (!row.bodyPhoto) throw new PermanentJobError("La foto de cuerpo ya no existe");
  const garments = row.outfit.items.map((i) => i.garment);
  const steps = planSteps(garments);
  if (steps.length === 0) throw new PermanentJobError("Nada que vestir");

  await db.tryOnImage.update({ where: { id: row.id }, data: { status: "PROCESSING" } });
  const t0 = Date.now();
  // URLs firmadas de 10 min: el proveedor las baja y no quedan públicas.
  const byId = new Map(garments.map((g) => [g.id, g]));
  const paths = [
    row.bodyPhoto.storagePath,
    ...steps.map((s) => garmentImagePath(byId.get(s.garmentId)!)),
  ];
  const urls = await storage.createSignedReadUrls(paths, 600);
  let current = urls.get(row.bodyPhoto.storagePath);
  if (!current) throw new Error("No se pudo firmar la foto de cuerpo");
  let calls = 0;
  try {
    for (const s of steps) {
      const garmentUrl = urls.get(garmentImagePath(byId.get(s.garmentId)!));
      if (!garmentUrl) throw new Error("No se pudo firmar la foto de la prenda");
      current = await provider.render(current, garmentUrl, s.category);
      calls++;
    }
    const { bytes, contentType } = await imageBytes(current);
    const ext = contentType.includes("png") ? "png" : "jpg";
    const storagePath = `tryon/${row.userId}/${randomUUID()}.${ext}`;
    const { signedUploadUrl } = await storage.createSignedUpload(storagePath);
    const put = await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": ext === "png" ? "image/png" : "image/jpeg" },
      body: new Uint8Array(bytes),
    });
    if (!put.ok) throw new Error(`Storage: HTTP ${put.status}`);
    await db.tryOnImage.update({
      where: { id: row.id },
      data: {
        status: "READY",
        storagePath,
        costUsd: calls * provider.costPerCallUsd,
        latencyMs: Date.now() - t0,
        readyAt: new Date(),
        errorMessage: null,
      },
    });
    console.log(
      JSON.stringify({
        event: "tryon_ready",
        steps: calls,
        ms: Date.now() - t0,
        provider: provider.name,
      }),
    );
  } catch (err) {
    // Lo que sí se cobró (llamadas exitosas) cuenta para el tope aunque falle al final.
    await db.tryOnImage.update({
      where: { id: row.id },
      data: {
        status: "ERROR",
        errorMessage: String(err instanceof Error ? err.message : err).slice(0, 300),
        costUsd: calls * provider.costPerCallUsd,
        latencyMs: Date.now() - t0,
      },
    });
    // Sin reintento automático: cada intento cuesta. La persona puede pedirlo otra vez.
    throw new PermanentJobError(err instanceof Error ? err.message : String(err));
  }
}

/** Al borrar una foto de cuerpo: fuera sus try-on (filas e imágenes). */
export async function deleteTryOnsOfBody(
  db: PrismaClient,
  storage: StorageClient,
  bodyPhotoId: string,
) {
  const rows = await db.tryOnImage.findMany({
    where: { bodyPhotoId },
    select: { id: true, storagePath: true },
  });
  if (rows.length === 0) return;
  await db.tryOnImage.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  const paths = rows.flatMap((r) => (r.storagePath ? [r.storagePath] : []));
  if (paths.length) await storage.deleteObjects(paths).catch(console.error);
}

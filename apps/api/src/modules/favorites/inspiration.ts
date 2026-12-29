import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AI_DAILY_LIMIT, GARMENT_CATEGORIES } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import { buildContext } from "../ai/context.ts";
import { RECREATE_SYSTEM, RECREATE_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured } from "../ai/service.ts";
import { AiQuotaError, colombiaDayStart } from "../ai/usage.ts";
import { enqueue } from "../jobs/queue.ts";
import { breaksRules, type MatchGarment } from "../matches/candidates.ts";
import { isComplete, loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { ensureOutfit } from "../outfits/outfits.ts";
import { FAVORITE_LOOK_JOB, type FavoriteDeps } from "./favorites.ts";
import { fetchImage, type ImageType } from "./fetchImage.ts";

/**
 * Inspiración (pedido antes de la Fase 5): pintas de Pinterest, redes o fotos propias.
 * - Desde un enlace: el servidor baja la imagen (fetchImage) y la analiza como cualquier foto.
 * - "Armar algo parecido con mi clóset": la IA arma 1-3 pintas con el inventario y dice qué falta.
 */

const EXT: Record<ImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

async function aiLeft(db: PrismaClient, userId: string) {
  const used = await db.aiCallLog.count({
    where: { userId, createdAt: { gte: colombiaDayStart() } },
  });
  return AI_DAILY_LIMIT - used;
}

const FromUrlSchema = z.object({ url: z.string().trim().min(8).max(2000) }).strict();

/** POST /v1/favorites/from-url { url } → baja la imagen y encola su análisis. */
export async function addFromUrl(deps: FavoriteDeps, userId: string, raw: unknown) {
  const { db, storage } = deps;
  const body = FromUrlSchema.safeParse(raw);
  if (!body.success) throw badRequest("Pega un enlace válido");
  // A veces se comparte "mira esto https://pin.it/xyz": se toma el primer enlace del texto.
  const url = /https:\/\/\S+/i.exec(body.data.url)?.[0];
  if (!url) throw badRequest("El enlace debe empezar por https://");
  if ((await aiLeft(db, userId)) < 2)
    throw new HttpError(429, "ai_daily_limit", "Llegaste al tope de usos de la IA por hoy.");
  const { bytes, type } = await fetchImage(url);
  const photoPath = `evaluations/${userId}/${randomUUID()}.${EXT[type]}`;
  const { signedUploadUrl } = await storage.createSignedUpload(photoPath);
  const put = await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": type },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`Storage: HTTP ${put.status}`);
  const look = await db.favoriteLook.create({
    data: { userId, photoPath, sourceUrl: url.slice(0, 500) },
  });
  await enqueue(db, {
    type: FAVORITE_LOOK_JOB,
    key: `${FAVORITE_LOOK_JOB}:${look.id}`,
    payload: { lookId: look.id },
    userId,
  });
  return { added: 1, id: look.id };
}

/** Sin .transform(): se envía como JSON Schema. */
export const RecreateSchema = z.object({
  pintas: z.array(
    z.object({ prendas: z.array(z.string()), parecido: z.number(), por_que: z.string() }),
  ),
  falta: z.array(z.object({ descripcion: z.string(), categoria: z.enum(GARMENT_CATEGORIES) })),
  consejo: z.string(),
});
export type RecreateResult = z.infer<typeof RecreateSchema>;

export interface Recreation {
  outfits: { garmentIds: string[]; codes: string[]; similarity: number; why: string }[];
  missing: { description: string; category: string }[];
  tip: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Solo pintas completas, con códigos del clóset y sin romper reglas. */
export function sanitizeRecreation(
  r: RecreateResult,
  inventory: Map<string, MatchGarment>,
  rules: Parameters<typeof breaksRules>[1],
): Recreation {
  const byLower = new Map([...inventory].map(([c, g]) => [c.toLowerCase(), g]));
  const needShoes = [...inventory.values()].some((g) => g.category === "SHOES");
  const outfits: Recreation["outfits"] = [];
  for (const o of r.pintas.slice(0, 3)) {
    const gs = [
      ...new Map(
        o.prendas
          .flatMap((c) => byLower.get(c.replace(/\s+/g, "").toLowerCase()) ?? [])
          .map((g) => [g.id, g]),
      ).values(),
    ];
    if (gs.length === 0 || !isComplete(gs, needShoes) || breaksRules(gs, rules)) continue;
    outfits.push({
      garmentIds: gs.map((g) => g.id),
      codes: gs.map((g) => g.code),
      similarity: Math.min(5, Math.max(1, Math.round(o.parecido))),
      why: clip(o.por_que.trim(), 200),
    });
  }
  return {
    outfits,
    missing: r.falta
      .slice(0, 3)
      .map((f) => ({ description: clip(f.descripcion.trim(), 140), category: f.categoria })),
    tip: clip(r.consejo.trim(), 300),
  };
}

function mediaTypeOf(path: string): ImageType {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

/** POST /v1/favorites/:id/recreate → la IA arma algo parecido con el clóset (≈ 10-20 s). */
export async function recreateLook(deps: FavoriteDeps, userId: string, id: string) {
  const { db } = deps;
  if (!z.uuid().safeParse(id).success) throw notFound();
  const look = await db.favoriteLook.findFirst({ where: { id, userId } });
  if (!look) throw notFound("Foto no encontrada");
  const garments = await loadMatchGarments(db, userId);
  if (garments.length < 2)
    throw badRequest("Primero sube algunas prendas a tu clóset para armar algo parecido");
  await db.favoriteLook.update({ where: { id }, data: { recreationStatus: "PROCESSING" } });
  try {
    const { rules } = await loadStyleConstraints(db, userId);
    const ctx = await buildContext(db, userId);
    const bytes = await deps.storage.download(look.photoPath);
    const result = await runStructured(deps.ai(), {
      task: "recreate_look",
      promptVersion: RECREATE_VERSION,
      userId,
      system: RECREATE_SYSTEM,
      contextBlocks: ctx.blocks,
      images: [
        { mediaType: mediaTypeOf(look.photoPath), base64: Buffer.from(bytes).toString("base64") },
      ],
      instruction: "Arma algo parecido a esta pinta con mi clóset.",
      schema: RecreateSchema,
      effort: "medium",
      maxTokens: 4000,
    });
    const clean = sanitizeRecreation(result, new Map(garments.map((g) => [g.code, g])), rules);
    await db.favoriteLook.update({
      where: { id },
      data: {
        recreation: clean as unknown as Prisma.InputJsonValue,
        recreationStatus: "READY",
      },
    });
    return clean;
  } catch (err) {
    await db.favoriteLook.update({ where: { id }, data: { recreationStatus: "ERROR" } });
    if (err instanceof AiQuotaError) throw new HttpError(429, "ai_quota", err.message);
    if (err instanceof AiRefusalError)
      throw new HttpError(422, "ai_refusal", "La IA no pudo analizar esa foto.");
    throw err;
  }
}

/** POST /v1/favorites/:id/recreate/:index/save → guarda la pinta (queda favorita). */
export async function saveRecreation(db: PrismaClient, userId: string, id: string, index: number) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const look = await db.favoriteLook.findFirst({ where: { id, userId } });
  const o = (look?.recreation as Recreation | null)?.outfits[index];
  if (!o) throw notFound("Pinta no encontrada");
  const garments = await db.garment.findMany({
    where: { userId, id: { in: o.garmentIds }, status: { in: ["ACTIVE", "TO_FIX"] } },
    select: { id: true, code: true, category: true },
  });
  if (garments.length !== o.garmentIds.length || garments.some((g) => !g.code || !g.category))
    throw badRequest("Alguna prenda de esa pinta ya no está en tu clóset");
  const outfit = await ensureOutfit(
    db,
    userId,
    garments.map((g) => ({ id: g.id, code: g.code!, category: g.category! })),
    { origin: "AI", explanation: o.why },
  );
  await db.outfit.update({ where: { id: outfit.id }, data: { isFavorite: true } });
  return { ok: true, outfitId: outfit.id };
}

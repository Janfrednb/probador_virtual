import { z } from "zod";
import type { SwipeTastes } from "../matches/affinity.ts";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AI_DAILY_LIMIT, GARMENT_CATEGORIES, type GarmentCategory } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import {
  FAVORITE_LOOK_SYSTEM,
  FAVORITE_LOOK_VERSION,
  FAVORITE_TASTES_SYSTEM,
  FAVORITE_TASTES_VERSION,
} from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { AiQuotaError, colombiaDayStart } from "../ai/usage.ts";
import { PermanentJobError, enqueue } from "../jobs/queue.ts";
import { ensureOutfit } from "../outfits/outfits.ts";
import { withThumbs } from "../rotation/urls.ts";
import type { Recreation } from "./inspiration.ts";

export const FAVORITE_LOOK_JOB = "favorite.analyze";
export const FAVORITE_TASTES_JOB = "favorite.summarize";
export const MAX_FAVORITES_PER_BATCH = 20;

// Sin .transform(): los esquemas se envían como JSON Schema.
export const FavoriteLookSchema = z.object({
  calidad_foto: z.object({ ok: z.boolean(), problema: z.string().nullable() }),
  es_mia: z.boolean(),
  prendas: z.array(
    z.object({
      descripcion: z.string(),
      categoria: z.enum(GARMENT_CATEGORIES),
      codigo: z.string().nullable(),
    }),
  ),
  colores: z.array(z.string()),
  silueta: z.string(),
  estilo: z.string(),
  por_que_funciona: z.string(),
});
export type FavoriteLookResult = z.infer<typeof FavoriteLookSchema>;

export const TastesSchema = z.object({
  colores: z.array(z.string()),
  siluetas: z.array(z.string()),
  combinaciones: z.array(z.string()),
  estilo: z.string(),
  ideas: z.array(
    z.object({ titulo: z.string(), prendas: z.array(z.string()), por_que: z.string() }),
  ),
  resumen: z.string(),
});
export type TastesResult = z.infer<typeof TastesSchema>;

/** Lo que se guarda en StyleProfile.learnedTastes (2.14; la Fase 3 sumará lo de los swipes). */
export interface LearnedTastes extends TastesResult {
  fuente: "favoritas";
  pintas: number;
  editadoPorUsuario: boolean;
  actualizado: string;
  /** Fase 3: lo aprendido de los votos del probador (solo código, matches/tastes.ts). */
  swipes?: SwipeTastes;
}

/** Códigos del inventario o null: nunca un código inventado (criterio de la 2.14). */
export function sanitizeLook(r: FavoriteLookResult, inventory: Set<string>): FavoriteLookResult {
  const byLower = new Map([...inventory].map((c) => [c.toLowerCase(), c]));
  const seen = new Set<string>();
  return {
    ...r,
    prendas: r.prendas.map((p) => {
      const code = p.codigo
        ? (byLower.get(p.codigo.replace(/\s+/g, "").toLowerCase()) ?? null)
        : null;
      // La misma prenda no puede aparecer dos veces en una foto.
      if (code && seen.has(code)) return { ...p, codigo: null };
      if (code) seen.add(code);
      return { ...p, codigo: code };
    }),
  };
}

export function sanitizeTastes(r: TastesResult, inventory: Set<string>): TastesResult {
  const byLower = new Map([...inventory].map((c) => [c.toLowerCase(), c]));
  return {
    ...r,
    ideas: r.ideas
      .map((i) => ({
        ...i,
        prendas: [
          ...new Set(
            i.prendas
              .map((c) => byLower.get(c.replace(/\s+/g, "").toLowerCase()))
              .filter((c): c is string => !!c),
          ),
        ],
      }))
      .filter((i) => i.prendas.length >= 2)
      // Una idea por combinación de prendas (con clósets chicos la IA tiende a repetir).
      .filter(
        (i, idx, all) =>
          all.findIndex(
            (j) => [...j.prendas].sort().join("+") === [...i.prendas].sort().join("+"),
          ) === idx,
      )
      .slice(0, 5),
    resumen: r.resumen.trim().slice(0, 600),
  };
}

const AddSchema = z
  .object({ photoPaths: z.array(z.string().min(1).max(300)).min(1).max(MAX_FAVORITES_PER_BATCH) })
  .strict();

/** POST /v1/favorites: registra las fotos ya subidas y encola su análisis. */
export async function addFavorites(db: PrismaClient, userId: string, raw: unknown) {
  const body = AddSchema.safeParse(raw);
  if (!body.success) throw badRequest(`Entre 1 y ${MAX_FAVORITES_PER_BATCH} fotos por vez`);
  if (body.data.photoPaths.some((p) => !p.startsWith(`evaluations/${userId}/`)))
    throw badRequest("Foto inválida");
  // Cada foto es 1 uso de IA, más el resumen: avisar antes si no alcanza el tope de hoy.
  const used = await db.aiCallLog.count({
    where: { userId, createdAt: { gte: colombiaDayStart() } },
  });
  const left = AI_DAILY_LIMIT - used;
  if (body.data.photoPaths.length + 1 > left)
    throw new HttpError(
      429,
      "ai_daily_limit",
      left <= 1
        ? "Llegaste al tope de usos de la IA por hoy. Mañana se renueva."
        : `Hoy te quedan ${left} usos de la IA: sube máximo ${left - 1} fotos (o sigue mañana).`,
    );
  const looks = await db.$transaction(
    body.data.photoPaths.map((photoPath) =>
      db.favoriteLook.create({ data: { userId, photoPath } }),
    ),
  );
  for (const l of looks)
    await enqueue(db, {
      type: FAVORITE_LOOK_JOB,
      key: `${FAVORITE_LOOK_JOB}:${l.id}`,
      payload: { lookId: l.id },
      userId,
    });
  return { added: looks.length };
}

export interface FavoriteDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

/** Trabajo favorite.analyze: una foto. Al terminar la última del lote, encola el resumen. */
export async function analyzeLook(deps: FavoriteDeps, lookId: string): Promise<void> {
  const { db } = deps;
  const look = await db.favoriteLook.findUnique({ where: { id: lookId } });
  if (!look) return; // la borraron mientras esperaba
  await db.favoriteLook.update({ where: { id: lookId }, data: { status: "PROCESSING" } });
  const ctx = await buildContext(db, look.userId);
  const bytes = await deps.storage.download(look.photoPath);
  let result: FavoriteLookResult;
  try {
    result = await runStructured(deps.ai(), {
      task: "favorite_outfits",
      promptVersion: FAVORITE_LOOK_VERSION,
      userId: look.userId,
      system: FAVORITE_LOOK_SYSTEM,
      contextBlocks: ctx.blocks,
      images: [
        { mediaType: mediaTypeOf(look.photoPath), base64: Buffer.from(bytes).toString("base64") },
      ],
      instruction: "Analiza esta pinta favorita.",
      schema: FavoriteLookSchema,
      effort: "low",
      maxTokens: 2500,
    });
  } catch (err) {
    if (err instanceof AiRefusalError || err instanceof AiQuotaError)
      throw new PermanentJobError(err.message);
    throw err;
  }
  const clean = sanitizeLook(result, ctx.codes);

  // Pinta propia con al menos 2 prendas del clóset: queda guardada como favorita.
  let outfitId: string | null = null;
  const codes = clean.prendas.flatMap((p) => (p.codigo ? [p.codigo] : []));
  if (clean.es_mia && codes.length >= 2) {
    const rows = await db.garment.findMany({
      where: { userId: look.userId, code: { in: codes } },
      select: { id: true, code: true, category: true },
    });
    const garments = rows.flatMap((g) =>
      g.code && g.category
        ? [{ id: g.id, code: g.code, category: g.category as GarmentCategory }]
        : [],
    );
    if (garments.length >= 2) {
      const o = await ensureOutfit(db, look.userId, garments, {
        origin: "MANUAL",
        explanation: clean.por_que_funciona,
      });
      await db.outfit.update({ where: { id: o.id }, data: { isFavorite: true } });
      outfitId = o.id;
    }
  }
  await db.favoriteLook.update({
    where: { id: lookId },
    data: { status: "READY", result: clean as unknown as Prisma.InputJsonValue, outfitId },
  });
  await maybeSummarize(db, look.userId);
}

/** Si ya no queda ninguna foto en análisis, encola el resumen de gustos. */
async function maybeSummarize(db: PrismaClient, userId: string) {
  const busy = await db.favoriteLook.count({
    where: { userId, status: { in: ["PENDING", "PROCESSING"] } },
  });
  if (busy > 0) return;
  await enqueue(db, {
    type: FAVORITE_TASTES_JOB,
    key: `${FAVORITE_TASTES_JOB}:${userId}`,
    payload: { userId },
    userId,
  });
}

/** El análisis de una foto se rindió: queda en ERROR y el resumen sigue con las demás. */
export async function giveUpLook(db: PrismaClient, lookId: string) {
  const look = await db.favoriteLook
    .update({ where: { id: lookId }, data: { status: "ERROR" } })
    .catch(() => null);
  if (look) await maybeSummarize(db, look.userId);
}

function lookLine(i: number, r: FavoriteLookResult): string {
  const items = r.prendas.map((p) => (p.codigo ? `${p.codigo} (${p.descripcion})` : p.descripcion));
  return `${i + 1}. ${r.es_mia ? "propia" : "inspiración"} | ${items.join(", ")} | colores ${r.colores.join(", ")} | silueta ${r.silueta} | estilo ${r.estilo} | ${r.por_que_funciona}`;
}

/** Trabajo favorite.summarize: todas las favoritas analizadas → learnedTastes. */
export async function summarizeTastes(deps: FavoriteDeps, userId: string): Promise<void> {
  const { db } = deps;
  const looks = await db.favoriteLook.findMany({
    where: { userId, status: "READY" },
    orderBy: { createdAt: "asc" },
    select: { result: true },
  });
  const results = looks.flatMap((l) => {
    const r = FavoriteLookSchema.safeParse(l.result);
    return r.success ? [r.data] : [];
  });
  const profile = await db.styleProfile.findUnique({ where: { userId } });
  const prev = (profile?.learnedTastes ?? null) as LearnedTastes | null;
  if (results.length === 0) return;

  const ctx = await buildContext(db, userId);
  let tastes: TastesResult;
  try {
    tastes = await runStructured(deps.ai(), {
      task: "favorite_outfits",
      promptVersion: FAVORITE_TASTES_VERSION,
      userId,
      system: FAVORITE_TASTES_SYSTEM,
      contextBlocks: ctx.blocks,
      instruction: ["PINTAS FAVORITAS", ...results.map((r, i) => lookLine(i, r))].join("\n"),
      schema: TastesSchema,
      effort: "medium",
      maxTokens: 4000,
    });
  } catch (err) {
    if (err instanceof AiRefusalError || err instanceof AiQuotaError)
      throw new PermanentJobError(err.message);
    throw err;
  }
  const clean = sanitizeTastes(tastes, ctx.codes);
  const learned: LearnedTastes = {
    ...clean,
    // Si la persona reescribió el resumen a mano, se conserva su texto.
    resumen: prev?.editadoPorUsuario ? prev.resumen : clean.resumen,
    editadoPorUsuario: prev?.editadoPorUsuario ?? false,
    fuente: "favoritas",
    pintas: results.length,
    actualizado: new Date().toISOString(),
    // Lo aprendido del probador (Fase 3) se conserva.
    ...(prev?.swipes ? { swipes: prev.swipes } : {}),
  };
  const json = learned as unknown as Prisma.InputJsonValue;
  await db.styleProfile.upsert({
    where: { userId },
    update: { learnedTastes: json },
    create: {
      userId,
      learnedTastes: json,
      targetStyle: "",
      priorities: [],
      rules: [],
      colorimetry: {},
      proportions: {},
    },
  });
}

/** GET /v1/favorites → fotos con su análisis + gustos aprendidos. */
export async function listFavorites(db: PrismaClient, storage: StorageClient, userId: string) {
  const [looks, profile] = await Promise.all([
    db.favoriteLook.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.styleProfile.findUnique({ where: { userId }, select: { learnedTastes: true } }),
  ]);
  const urls = looks.length
    ? await storage.createSignedReadUrls(
        looks.map((l) => l.photoPath),
        3600,
      )
    : new Map<string, string>();
  // Prendas de "algo parecido con mi clóset", con miniatura.
  const recIds = [
    ...new Set(
      looks.flatMap(
        (l) =>
          (l.recreation as { outfits?: { garmentIds: string[] }[] } | null)?.outfits?.flatMap(
            (o) => o.garmentIds,
          ) ?? [],
      ),
    ),
  ];
  const recGarments = recIds.length
    ? new Map(
        (
          await withThumbs(
            storage,
            await db.garment.findMany({
              where: { userId, id: { in: recIds } },
              select: {
                id: true,
                code: true,
                name: true,
                category: true,
                subcategory: true,
                primaryColor: true,
                photoPath: true,
                cutoutPath: true,
              },
            }),
          )
        ).map((g) => [g.id, g]),
      )
    : new Map();
  const summarizing = await db.job.count({
    where: { userId, type: FAVORITE_TASTES_JOB, status: { in: ["PENDING", "PROCESSING"] } },
  });
  return {
    looks: looks.map((l) => ({
      id: l.id,
      status: l.status,
      outfitId: l.outfitId,
      createdAt: l.createdAt,
      photoUrl: urls.get(l.photoPath) ?? null,
      result: l.result as FavoriteLookResult | null,
      sourceUrl: l.sourceUrl,
      recreationStatus: l.recreationStatus,
      recreation: l.recreation
        ? {
            ...(l.recreation as unknown as Recreation),
            outfits: (l.recreation as unknown as Recreation).outfits.map((o) => ({
              ...o,
              garments: o.garmentIds.flatMap((gid) => recGarments.get(gid) ?? []),
            })),
          }
        : null,
    })),
    // Solo si ya hay resumen de favoritas: lo del probador solo (swipes) no es un resumen.
    tastes: (profile?.learnedTastes as Partial<LearnedTastes> | null)?.fuente
      ? (profile!.learnedTastes as unknown as LearnedTastes)
      : null,
    summarizing: summarizing > 0,
  };
}

/** PATCH /v1/favorites/tastes { resumen } → el resumen es editable (criterio de la 2.14). */
export async function editTastes(db: PrismaClient, userId: string, raw: unknown) {
  const body = z
    .object({ resumen: z.string().trim().min(1).max(600) })
    .strict()
    .safeParse(raw);
  if (!body.success) throw badRequest("El resumen no puede quedar vacío (máximo 600 caracteres)");
  const profile = await db.styleProfile.findUnique({
    where: { userId },
    select: { learnedTastes: true },
  });
  const prev = profile?.learnedTastes as LearnedTastes | null | undefined;
  if (!prev?.fuente) throw notFound("Aún no hay gustos aprendidos");
  const next: LearnedTastes = { ...prev, resumen: body.data.resumen, editadoPorUsuario: true };
  await db.styleProfile.update({
    where: { userId },
    data: { learnedTastes: next as unknown as Prisma.InputJsonValue },
  });
  return next;
}

/** DELETE /v1/favorites/:id → borra la foto y su análisis (la pinta guardada se queda). */
export async function deleteFavorite(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const look = await db.favoriteLook.findFirst({ where: { id, userId } });
  if (!look) throw notFound();
  await db.favoriteLook.delete({ where: { id } });
  await storage.deleteObjects([look.photoPath]).catch(() => undefined);
}

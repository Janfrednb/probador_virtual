import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { OCCASIONS, OCCASION_LABELS, normalizeCode, type GarmentCategory } from "@pv/shared";
import { OutfitEvaluationSchema, type OutfitEvaluationResult } from "@pv/shared/ai";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import { EVALUATE_OUTFIT_SYSTEM, EVALUATE_OUTFIT_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { assertAiQuota } from "../ai/usage.ts";
import { ensureOutfit, recordWear, type OutfitGarment } from "../outfits/outfits.ts";

export const EvaluateInputSchema = z
  .object({
    photoPath: z.string().min(1).max(300),
    occasion: z.enum(OCCASIONS).nullable().default(null),
    weather: z.string().trim().max(40).nullable().default(null),
    /** Códigos que la persona dice llevar ("c14", "P 4"…). */
    codes: z.array(z.string().max(10)).max(10).default([]),
  })
  .strict();

/**
 * La IA solo puede citar códigos del inventario (criterio de la 2.10): los que no existen se
 * quitan de "prendas_usadas" y de los ajustes; las reglas citadas deben existir en el perfil.
 */
export function sanitizeEvaluation(
  r: OutfitEvaluationResult,
  inventory: Set<string>,
  ruleIds: Set<string>,
): { result: OutfitEvaluationResult; dropped: string[] } {
  const dropped = new Set<string>();
  const byLower = new Map([...inventory].map((c) => [c.toLowerCase(), c]));
  const fix = (c: string | null): string | null => {
    if (!c) return null;
    const hit = byLower.get(c.replace(/\s+/g, "").toLowerCase());
    if (!hit) dropped.add(c);
    return hit ?? null;
  };
  const used = [...new Set(r.prendas_usadas.map(fix).filter((c): c is string => !!c))];
  return {
    result: {
      ...r,
      lo_que_esta_bien: r.lo_que_esta_bien.slice(0, 4),
      ajustes: r.ajustes
        .slice(0, 4)
        .map((a) => ({ ...a, prenda: fix(a.prenda), reemplazo: fix(a.reemplazo) })),
      prendas_usadas: used,
      reglas_incumplidas: r.reglas_incumplidas.filter((id) => ruleIds.has(id)),
    },
    dropped: [...dropped],
  };
}

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

const LIST_SELECT = {
  id: true,
  photoPaths: true,
  verdict: true,
  status: true,
  outfitId: true,
  createdAt: true,
  result: true,
} as const;

/** POST /v1/evaluations: evalúa en la misma petición (≈ 15-25 s) y guarda el resultado. */
export async function evaluateOutfit(
  deps: { db: PrismaClient; storage: StorageClient; ai: () => AiDeps },
  userId: string,
  raw: unknown,
) {
  const { db, storage } = deps;
  const parsed = EvaluateInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("Falta la foto de la pinta");
  const input = parsed.data;
  if (!input.photoPath.startsWith(`evaluations/${userId}/`)) throw badRequest("Foto inválida");
  await assertAiQuota(db, userId);

  const ctx = await buildContext(db, userId);
  const said = input.codes
    .map((c) => normalizeCode(c))
    .filter((c): c is string => !!c && ctx.codes.has(c));
  const bytes = await storage.download(input.photoPath).catch(() => {
    throw badRequest("No se encontró la foto; vuelve a tomarla");
  });
  const profile = await db.styleProfile.findUnique({ where: { userId }, select: { rules: true } });
  const ruleIds = new Set(
    ((profile?.rules ?? []) as { id?: string }[]).flatMap((r) => (r.id ? [r.id] : [])),
  );

  const evaluation = await db.evaluation.create({
    data: {
      userId,
      type: "OUTFIT",
      photoPaths: [input.photoPath],
      input: { occasion: input.occasion, weather: input.weather, codes: said },
      status: "PROCESSING",
      promptVersion: EVALUATE_OUTFIT_VERSION,
    },
  });
  const instruction = [
    `Ocasión: ${input.occasion ? OCCASION_LABELS[input.occasion] : "no indicó"}.`,
    `Clima hoy: ${input.weather ?? "no indicó"}.`,
    `Prendas que el usuario dice llevar: ${said.length > 0 ? said.join(", ") : "no indicó"}.`,
  ].join(" ");

  let result: OutfitEvaluationResult;
  try {
    result = await runStructured(deps.ai(), {
      task: "evaluate_outfit",
      promptVersion: EVALUATE_OUTFIT_VERSION,
      userId,
      system: EVALUATE_OUTFIT_SYSTEM,
      contextBlocks: ctx.blocks,
      images: [
        { mediaType: mediaTypeOf(input.photoPath), base64: Buffer.from(bytes).toString("base64") },
      ],
      instruction,
      schema: OutfitEvaluationSchema,
      effort: "low",
      maxTokens: 3000,
    });
  } catch (err) {
    await db.evaluation.update({ where: { id: evaluation.id }, data: { status: "ERROR" } });
    if (err instanceof AiRefusalError)
      throw new HttpError(422, "ai_refused", "La IA no pudo evaluar esta foto. Prueba con otra.");
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, "ai_failed", "No se pudo evaluar ahora. Intenta de nuevo.");
  }
  const clean = sanitizeEvaluation(result, ctx.codes, ruleIds);
  if (clean.dropped.length > 0)
    console.warn(JSON.stringify({ event: "evaluation_unknown_codes", codes: clean.dropped }));

  await db.evaluation.update({
    where: { id: evaluation.id },
    data: { status: "READY", result: clean.result, verdict: clean.result.veredicto },
  });
  return getEvaluation(db, storage, userId, evaluation.id);
}

async function own(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const e = await db.evaluation.findFirst({
    where: { id, userId, type: "OUTFIT" },
    select: { ...LIST_SELECT, input: true },
  });
  if (!e) throw notFound();
  return e;
}

/** Detalle con la foto firmada y las prendas citadas (miniatura, tipo, color). */
export async function getEvaluation(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  const e = await own(db, userId, id);
  const result = e.result as OutfitEvaluationResult | null;
  const codes = new Set([
    ...(result?.prendas_usadas ?? []),
    ...(result?.ajustes ?? []).flatMap((a) =>
      [a.prenda, a.reemplazo].filter((c): c is string => !!c),
    ),
  ]);
  const garments = codes.size
    ? await db.garment.findMany({
        where: { userId, code: { in: [...codes] } },
        select: {
          id: true,
          code: true,
          category: true,
          subcategory: true,
          primaryColor: true,
          photoPath: true,
        },
      })
    : [];
  const thumbs = garments.map((g) => g.photoPath.replace(/\.[a-z]+$/, "_t.webp"));
  const urls = await storage.createSignedReadUrls(
    [...e.photoPaths, ...thumbs, ...garments.map((g) => g.photoPath)],
    3600,
  );
  return {
    id: e.id,
    status: e.status,
    verdict: e.verdict,
    outfitId: e.outfitId,
    createdAt: e.createdAt,
    input: e.input,
    result,
    photoUrl: urls.get(e.photoPaths[0]!) ?? null,
    garments: garments.map(({ photoPath, ...g }, i) => ({
      ...g,
      thumbUrl: urls.get(thumbs[i]!) ?? urls.get(photoPath) ?? null,
    })),
  };
}

/** Últimas evaluaciones (para volver a ver un resultado). */
export async function listEvaluations(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.evaluation.findMany({
    where: { userId, type: "OUTFIT", status: "READY" },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: LIST_SELECT,
  });
  const urls = await storage.createSignedReadUrls(
    rows.map((r) => r.photoPaths[0]!),
    3600,
  );
  return rows.map((r) => ({
    id: r.id,
    verdict: r.verdict,
    outfitId: r.outfitId,
    createdAt: r.createdAt,
    titular: (r.result as OutfitEvaluationResult | null)?.titular ?? null,
    photoUrl: urls.get(r.photoPaths[0]!) ?? null,
  }));
}

/** Prendas activas citadas en la evaluación, listas para armar la pinta. */
async function evaluationGarments(
  db: PrismaClient,
  userId: string,
  result: OutfitEvaluationResult | null,
) {
  const codes = result?.prendas_usadas ?? [];
  const rows = await db.garment.findMany({
    where: { userId, code: { in: codes }, status: { notIn: ["SOLD", "GIVEN"] } },
    select: { id: true, code: true, category: true },
  });
  const garments = rows.flatMap((g) =>
    g.code && g.category
      ? [{ id: g.id, code: g.code, category: g.category as GarmentCategory } as OutfitGarment]
      : [],
  );
  if (garments.length < 2)
    throw new HttpError(
      409,
      "too_few_garments",
      "La IA no reconoció al menos 2 prendas de tu clóset en la foto.",
    );
  return garments;
}

/** 2.11 "Guardar como pinta": Outfit de origen EVALUATION (reutiliza si la firma ya existe). */
export async function saveAsOutfit(db: PrismaClient, userId: string, id: string) {
  const e = await own(db, userId, id);
  const result = e.result as OutfitEvaluationResult | null;
  const garments = await evaluationGarments(db, userId, result);
  const input = (e.input ?? {}) as {
    occasion?: (typeof OCCASIONS)[number] | null;
    weather?: string | null;
  };
  const outfit = await ensureOutfit(db, userId, garments, {
    origin: "EVALUATION",
    explanation: result?.titular ?? null,
    occasion: input.occasion ?? null,
    weather: input.weather ?? null,
  });
  await db.evaluation.update({ where: { id }, data: { outfitId: outfit.id } });
  return { outfitId: outfit.id, signature: outfit.signature, created: outfit.created, garments };
}

/** 2.11 "Me lo puse hoy": guarda la pinta (si hace falta) y registra el uso de hoy. */
export async function woreToday(db: PrismaClient, userId: string, id: string) {
  const saved = await saveAsOutfit(db, userId, id);
  const e = await own(db, userId, id);
  const input = (e.input ?? {}) as { occasion?: (typeof OCCASIONS)[number] | null };
  const wear = await recordWear(db, userId, {
    outfitId: saved.outfitId,
    garmentIds: saved.garments.map((g) => g.id),
    photoPath: e.photoPaths[0] ?? null,
    occasion: input.occasion ?? null,
  });
  return { outfitId: saved.outfitId, signature: saved.signature, counted: wear.counted };
}

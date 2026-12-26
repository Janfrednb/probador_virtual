import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import { CATEGORY_LABELS } from "@pv/shared";
import { notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import { FORGOTTEN_SYSTEM, FORGOTTEN_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { AiQuotaError, assertAiQuota } from "../ai/usage.ts";
import { PermanentJobError, enqueue } from "../jobs/queue.ts";
import { loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { combines, costPerUse, idleDays } from "./logic.ts";

export const ANALYZE_JOB = "garment.analyze";

const CAUSES = [
  "fit",
  "color_fuera_de_paleta",
  "no_combina",
  "ocasion_rara",
  "mantenimiento",
  "estado",
  "duplicada",
] as const;
export const ACTIONS = ["probar", "arreglar", "vender", "regalar"] as const;

/** Sin .transform(): el esquema se envía como JSON Schema. */
export const AnalysisSchema = z.object({
  causas: z.array(z.object({ tipo: z.enum(CAUSES), explicacion: z.string() })),
  accion: z.enum(ACTIONS),
  outfit_para_probar: z.array(z.string()),
  arreglo: z
    .object({ descripcion: z.string(), costo_min: z.number(), costo_max: z.number() })
    .nullable(),
  marketplace: z
    .object({
      titulo: z.string(),
      descripcion: z.string(),
      precio_min: z.number(),
      precio_max: z.number(),
    })
    .nullable(),
  siguiente_paso: z.string(),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

const cop = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

/** Texto listo para pegar en Marketplace. */
export function marketplaceText(m: NonNullable<Analysis["marketplace"]>): string {
  return `${m.titulo.trim()}\n\n${m.descripcion.trim()}\n\nPrecio: ${cop(m.precio_min)} - ${cop(m.precio_max)} COP`;
}

/** Deja solo códigos del clóset en la pinta para probar (y que incluya la prenda). */
export function sanitizeAnalysis(a: Analysis, codes: Set<string>, ownCode: string): Analysis {
  const byLower = new Map([...codes].map((c) => [c.toLowerCase(), c]));
  const outfit = [
    ...new Set(
      a.outfit_para_probar.flatMap((c) => byLower.get(c.replace(/\s+/g, "").toLowerCase()) ?? []),
    ),
  ];
  return {
    ...a,
    causas: a.causas.slice(0, 3),
    outfit_para_probar:
      a.accion === "probar" && outfit.includes(ownCode) && outfit.length >= 2 ? outfit : [],
    arreglo: a.accion === "arreglar" ? a.arreglo : null,
    marketplace: a.accion === "vender" ? a.marketplace : null,
  };
}

/** POST /v1/garments/:id/analyze { sell? } → encola el análisis (sell = ya decidió venderla). */
export async function requestAnalysis(db: PrismaClient, userId: string, id: string, raw: unknown) {
  const body = z
    .object({ sell: z.boolean().optional() })
    .strict()
    .safeParse(raw ?? {});
  if (!z.uuid().safeParse(id).success || !body.success) throw notFound();
  const g = await db.garment.findFirst({
    where: { id, userId, code: { not: null } },
    select: { id: true, analysisStatus: true },
  });
  if (!g) throw notFound("Prenda no encontrada");
  if (g.analysisStatus === "PENDING" || g.analysisStatus === "PROCESSING") return { queued: false };
  await assertAiQuota(db, userId);
  await db.garment.update({ where: { id }, data: { analysisStatus: "PENDING" } });
  await enqueue(db, {
    type: ANALYZE_JOB,
    key: `${ANALYZE_JOB}:${id}`,
    payload: { garmentId: id, sell: !!body.data.sell },
    userId,
  });
  return { queued: true };
}

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  return path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg";
}

export interface AnalyzeDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

/** Trabajo garment.analyze: la IA mira la prenda y su uso, y propone qué hacer. */
export async function analyzeGarment(
  deps: AnalyzeDeps,
  garmentId: string,
  opts: { sell?: boolean; now?: Date } = {},
): Promise<Analysis | null> {
  const { db, storage } = deps;
  const now = opts.now ?? new Date();
  const g = await db.garment.findUnique({ where: { id: garmentId } });
  if (!g || !g.code) return null;
  await db.garment.update({ where: { id: g.id }, data: { analysisStatus: "PROCESSING" } });

  const path = g.cutoutPath ?? g.photoPath;
  const bytes = await storage.download(path).catch(() => {
    throw new PermanentJobError("No se encontró la foto de la prenda");
  });
  const garments = await loadMatchGarments(db, g.userId);
  const { rules } = await loadStyleConstraints(db, g.userId);
  const me = garments.find((x) => x.id === g.id);
  const partners = me
    ? garments.filter((o) => o.id !== me.id && o.category !== me.category && combines(me, o, rules))
    : [];
  const ctx = await buildContext(db, g.userId);
  const cpu = costPerUse(g.priceCop, g.wearCount);
  const instruction = [
    "PRENDA",
    `Código: ${g.code} (${g.category ? CATEGORY_LABELS[g.category] : "sin categoría"})${g.name ? ` «${g.name}»` : ""}`,
    `Estado en el clóset: ${g.status}`,
    `Días sin usarla: ${idleDays(g, now)} · veces usada: ${g.wearCount}`,
    `Precio de compra: ${g.priceCop ? cop(g.priceCop) + " COP" : "no se sabe"}${cpu ? ` · costo por uso: ${cop(cpu)} COP` : ""}`,
    `Talla: ${g.size ?? "no se sabe"}${g.brand ? ` · marca: ${g.brand}` : ""}`,
    `Combina (según la app) con ${partners.length} prendas: ${
      partners
        .slice(0, 12)
        .map((p) => p.code)
        .join(", ") || "ninguna"
    }`,
    ...(opts.sell
      ? ["", "La persona ya decidió venderla: la acción es vender; escribe el anuncio."]
      : []),
  ].join("\n");

  let result: Analysis;
  try {
    result = await runStructured(deps.ai(), {
      task: "analyze_garment",
      promptVersion: FORGOTTEN_VERSION,
      userId: g.userId,
      system: FORGOTTEN_SYSTEM,
      contextBlocks: ctx.blocks,
      images: [{ mediaType: mediaTypeOf(path), base64: Buffer.from(bytes).toString("base64") }],
      instruction,
      schema: AnalysisSchema,
      effort: "low",
      maxTokens: 3000,
    });
  } catch (err) {
    if (err instanceof AiRefusalError || err instanceof AiQuotaError)
      throw new PermanentJobError(err.message);
    throw err;
  }
  const clean = sanitizeAnalysis(
    opts.sell ? { ...result, accion: "vender" } : result,
    new Set(garments.map((x) => x.code)),
    g.code,
  );
  await db.garment.update({
    where: { id: g.id },
    data: {
      analysis: clean as unknown as Prisma.InputJsonValue,
      analysisStatus: "READY",
      analyzedAt: now,
      ...(clean.marketplace ? { marketplaceText: marketplaceText(clean.marketplace) } : {}),
    },
  });
  return clean;
}

export async function giveUpAnalysis(db: PrismaClient, garmentId: string) {
  await db.garment.updateMany({
    where: { id: garmentId, analysisStatus: { not: "READY" } },
    data: { analysisStatus: "ERROR" },
  });
}

/** El análisis listo, para la web. */
export function analysisOf(raw: unknown): Analysis | null {
  const r = AnalysisSchema.safeParse(raw);
  return r.success ? r.data : null;
}

import { createHash } from "node:crypto";
import type { Garment, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { GARMENT_CATEGORIES, GARMENT_FITS } from "@pv/shared";
import type { StorageClient } from "../../lib/storage.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { TAG_GARMENT_SYSTEM, TAG_GARMENT_VERSION, tagGarmentInstruction } from "../ai/prompts.ts";
import { PermanentJobError } from "../jobs/queue.ts";

/**
 * Etiquetado de prendas (2.4): la IA mira la foto y llena tipo, color, estampado, fit, tela,
 * formalidad, temporada y notas de uso.
 * - Caché por tagHash = sha256(bytes de la foto) + versión del prompt: la misma foto nunca
 *   se paga dos veces (TagCache es global; el prompt no lleva datos del usuario).
 * - Lo que el usuario corrigió a mano no se sobreescribe.
 * - La categoría no se cambia aquí: si la IA opina distinto queda en aiTags (lo usa la 2.5).
 */

export const TAG_JOB = "garment.tag";

// Sin .transform(): el esquema se convierte a JSON Schema para la IA. Se normaliza al guardar.
const short = z.string().trim().min(1).max(60);

export const TagResultSchema = z.object({
  calidad_foto: z.object({
    ok: z.boolean(),
    problemas: z.array(
      z.enum(["oscura", "borrosa", "recortada", "varias_prendas", "no_es_prenda"]),
    ),
  }),
  categoria: z.enum(GARMENT_CATEGORIES),
  subcategoria: short,
  color_principal: z.object({
    nombre: short,
    hex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }),
  colores_secundarios: z.array(short).max(4),
  estampado: z.enum(["liso", "rayas", "cuadros", "grafico", "otro"]),
  fit: z.enum(["slim", "regular", "relaxed", "boxy", "oversize"]),
  tela_aparente: short.nullable(),
  formalidad: z.number().int().min(1).max(5),
  temporada: z.array(short).max(4),
  notas_uso: z.string().trim().max(300),
  marca_visible: z.string().trim().max(60).nullable(),
  talla_visible: z.string().trim().max(20).nullable(),
  confianza: z.object({
    categoria: z.number().min(0).max(1),
    fit: z.number().min(0).max(1),
    tela: z.number().min(0).max(1),
  }),
});
export type TagResult = z.infer<typeof TagResultSchema>;

export function tagHashOf(bytes: Uint8Array): string {
  return `${createHash("sha256").update(bytes).digest("hex")}:${TAG_GARMENT_VERSION}`;
}

type TaggableGarment = Pick<
  Garment,
  "primaryColor" | "fit" | "subcategory" | "brand" | "size" | "tagsSource"
>;

/**
 * Qué se escribe en la prenda. Color, fit y subcategoría: si el usuario los corrigió
 * (tagsSource MANUAL) solo se llenan los vacíos. Marca y talla: solo si están vacías.
 * El resto (estampado, tela, formalidad, temporada, notas) lo pone siempre la IA.
 */
export function tagUpdate(
  g: TaggableGarment,
  t: TagResult,
  tagHash: string,
): Prisma.GarmentUpdateInput {
  const manual = g.tagsSource === "MANUAL";
  const keep = <T>(current: T | null, ai: T): T => (manual && current !== null ? current : ai);
  const fit = t.fit.toUpperCase() as (typeof GARMENT_FITS)[number];
  return {
    subcategory: keep(g.subcategory, t.subcategoria.toLowerCase()),
    primaryColor: keep(g.primaryColor, t.color_principal.nombre.toLowerCase()),
    fit: keep(g.fit, fit),
    colorHex: t.color_principal.hex.toUpperCase(),
    secondaryColors: t.colores_secundarios.map((c) => c.toLowerCase()),
    pattern: t.estampado,
    fabric: t.tela_aparente?.toLowerCase() ?? null,
    formality: t.formalidad,
    seasons: t.temporada.map((x) => x.toLowerCase()),
    usageNotes: t.notas_uso || null,
    brand: g.brand ?? t.marca_visible,
    size: g.size ?? t.talla_visible,
    aiTags: t,
    tagHash,
    tagsSource: manual ? "MANUAL" : "AI",
    tagStatus: "READY",
  };
}

export interface TagDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

/** Trabajo garment.tag. Devuelve de dónde salieron las etiquetas (para logs y pruebas). */
export async function tagGarment(
  deps: TagDeps,
  garmentId: string,
): Promise<"ai" | "cache" | "skipped"> {
  const g = await deps.db.garment.findUnique({ where: { id: garmentId } });
  if (!g || g.status === "SOLD" || g.status === "GIVEN") return "skipped";

  await deps.db.garment.update({ where: { id: g.id }, data: { tagStatus: "PROCESSING" } });
  const bytes = await deps.storage.download(g.photoPath);
  const tagHash = tagHashOf(bytes);
  if (g.tagStatus === "READY" && g.tagHash === tagHash) {
    await deps.db.garment.update({ where: { id: g.id }, data: { tagStatus: "READY" } });
    return "skipped";
  }

  const cached = await deps.db.tagCache.findUnique({ where: { tagHash } });
  const fromCache = cached ? TagResultSchema.safeParse(cached.result) : null;
  if (fromCache?.success) {
    await deps.db.garment.update({
      where: { id: g.id },
      data: tagUpdate(g, fromCache.data, tagHash),
    });
    return "cache";
  }

  let result: TagResult;
  try {
    result = await runStructured(deps.ai(), {
      task: "tag_garment",
      promptVersion: TAG_GARMENT_VERSION,
      userId: g.userId,
      system: TAG_GARMENT_SYSTEM,
      images: [
        { mediaType: mediaTypeOf(g.photoPath), base64: Buffer.from(bytes).toString("base64") },
      ],
      instruction: tagGarmentInstruction(g.category),
      schema: TagResultSchema,
      effort: "low",
      maxTokens: 2000,
    });
  } catch (err) {
    if (err instanceof AiRefusalError) throw new PermanentJobError(err.message);
    throw err;
  }

  await deps.db.tagCache.upsert({
    where: { tagHash },
    create: { tagHash, result },
    update: {},
  });
  await deps.db.garment.update({ where: { id: g.id }, data: tagUpdate(g, result, tagHash) });
  return "ai";
}

/** Si el trabajo se rinde (último intento o error permanente), la prenda queda en ERROR. */
export async function markTagError(db: PrismaClient, garmentId: string): Promise<void> {
  await db.garment.updateMany({ where: { id: garmentId }, data: { tagStatus: "ERROR" } });
}

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

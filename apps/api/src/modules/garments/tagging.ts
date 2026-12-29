import { createHash } from "node:crypto";
import type { Garment, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { GARMENT_CATEGORIES, GARMENT_FITS } from "@pv/shared";
import type { StorageClient } from "../../lib/storage.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { TAG_GARMENT_SYSTEM, TAG_GARMENT_VERSION, tagGarmentInstruction } from "../ai/prompts.ts";
import { PermanentJobError } from "../jobs/queue.ts";
import { activateGarment } from "./activate.ts";
import { AiQuotaError } from "../ai/usage.ts";

/**
 * Etiquetado de prendas (2.4): la IA mira la foto y llena tipo, color, estampado, fit, tela,
 * formalidad, temporada y notas de uso.
 * - Caché por tagHash = sha256(bytes de la foto) + versión del prompt: la misma foto nunca
 *   se paga dos veces (TagCache es global; el prompt no lleva datos del usuario).
 * - Lo que el usuario corrigió a mano no se sobreescribe.
 * - 2.5: si la prenda está en DRAFT y la IA coincide con la categoría elegida (con confianza),
 *   se activa con su código. Si no, queda DRAFT y el usuario confirma con un toque.
 */

/** Por debajo de esta confianza en la categoría, se le pregunta al usuario. */
export const MIN_CATEGORY_CONFIDENCE = 0.7;

/** ¿Hay que pedirle al usuario que confirme la categoría? */
export function needsCategoryReview(chosen: string | null, t: TagResult): boolean {
  return (
    t.categoria !== chosen ||
    t.confianza.categoria < MIN_CATEGORY_CONFIDENCE ||
    t.calidad_foto.problemas.includes("no_es_prenda")
  );
}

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
  /** Lo que solo se ve en otras fotos o define el uso: "espalda descubierta". Vacío si nada. */
  detalles: z.string().trim().max(200),
  marca_visible: z.string().trim().max(60).nullable(),
  talla_visible: z.string().trim().max(20).nullable(),
  confianza: z.object({
    categoria: z.number().min(0).max(1),
    fit: z.number().min(0).max(1),
    tela: z.number().min(0).max(1),
  }),
});
export type TagResult = z.infer<typeof TagResultSchema>;

/** Huella de las fotos (en orden) + versión del prompt: la misma prenda no se etiqueta dos veces. */
export function tagHashOf(photos: Uint8Array | Uint8Array[]): string {
  const h = createHash("sha256");
  for (const b of Array.isArray(photos) ? photos : [photos]) {
    h.update(createHash("sha256").update(b).digest());
  }
  return `${h.digest("hex")}:${TAG_GARMENT_VERSION}`;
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
    designDetails: t.detalles || null,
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
  const source = await applyTags(deps, garmentId);
  if (source !== "skipped") await settleCategory(deps.db, garmentId);
  return source;
}

/** DRAFT recién etiquetada: se activa sola si la categoría cuadra; si no, espera al usuario. */
async function settleCategory(db: PrismaClient, garmentId: string): Promise<void> {
  const g = await db.garment.findUnique({
    where: { id: garmentId },
    select: { status: true, category: true, aiTags: true },
  });
  if (!g || g.status !== "DRAFT" || !g.category) return;
  const t = TagResultSchema.safeParse(g.aiTags);
  if (t.success && !needsCategoryReview(g.category, t.data)) {
    await activateGarment(db, garmentId, g.category);
  }
}

async function applyTags(deps: TagDeps, garmentId: string): Promise<"ai" | "cache" | "skipped"> {
  const g = await deps.db.garment.findUnique({
    where: { id: garmentId },
    include: { customCategory: { select: { name: true } } },
  });
  if (!g || g.status === "SOLD" || g.status === "GIVEN") return "skipped";

  await deps.db.garment.update({ where: { id: g.id }, data: { tagStatus: "PROCESSING" } });
  const paths = [g.photoPath, ...g.extraPhotoPaths];
  const photos = await Promise.all(paths.map((p) => deps.storage.download(p)));
  const tagHash = tagHashOf(photos.length === 1 ? photos[0]! : photos);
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
      images: photos.map((b, i) => ({
        mediaType: mediaTypeOf(paths[i]!),
        base64: Buffer.from(b).toString("base64"),
      })),
      instruction: tagGarmentInstruction(g.category, photos.length, g.customCategory?.name),
      schema: TagResultSchema,
      // medium: distinguir bien la estructura (chaqueta doblada vs pantalón) vale el costo.
      effort: "medium",
      maxTokens: 2000,
    });
  } catch (err) {
    if (err instanceof AiRefusalError || err instanceof AiQuotaError)
      throw new PermanentJobError(err.message);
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

/**
 * El etiquetado se rindió (último intento o error permanente): la prenda queda en ERROR y,
 * si seguía en DRAFT, se activa con la categoría que eligió el usuario para no bloquearla.
 */
export async function giveUpTagging(db: PrismaClient, garmentId: string): Promise<void> {
  await db.garment.updateMany({ where: { id: garmentId }, data: { tagStatus: "ERROR" } });
  const g = await db.garment.findUnique({
    where: { id: garmentId },
    select: { status: true, category: true },
  });
  if (g?.status === "DRAFT" && g.category) await activateGarment(db, garmentId, g.category);
}

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

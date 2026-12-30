import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import { HAIR_BEARD_SYSTEM, HAIR_BEARD_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps, type AiImage } from "../ai/service.ts";
import { assertAiQuota } from "../ai/usage.ts";

/**
 * Fase 7 · Pelo y barba: análisis con fotos de cara (frente y perfil), 2 cortes con
 * instrucciones para el barbero, barba (si aplica), peinado y comparación con el análisis
 * anterior. Se guarda como Evaluation de tipo HAIR_BEARD (historial de fotos incluido).
 */

/** Esquema que se le pide a la IA (sin transformaciones). */
export const HairSchema = z.object({
  calidad_fotos: z.object({ ok: z.boolean(), problema: z.string().nullable() }),
  analisis: z.object({
    forma_cara: z.string(),
    pelo: z.object({
      textura: z.enum(["liso", "ondulado", "rizado", "afro"]),
      densidad: z.enum(["baja", "media", "alta"]),
      notas: z.string(),
    }),
    barba: z
      .object({ zonas_densas: z.array(z.string()), zonas_menos_densas: z.array(z.string()) })
      .nullable(),
  }),
  cortes: z.array(
    z.object({
      nombre: z.string(),
      por_que: z.string(),
      instrucciones_barbero: z.array(z.string()),
      frase_para_pedirlo: z.string(),
      mantenimiento_semanas: z.number(),
    }),
  ),
  barba: z
    .object({
      estilo: z.string(),
      largos: z.array(z.object({ zona: z.string(), largo: z.string() })),
      lineas: z.string(),
    })
    .nullable(),
  peinado: z.object({ producto: z.string(), pasos: z.array(z.string()), minutos: z.number() }),
  comparacion_antes_despues: z.string().nullable(),
  siguiente_paso: z.string(),
});
export type HairResult = z.infer<typeof HairSchema>;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clampInt = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)));

/**
 * Lo que el código garantiza encima de la IA: 1-2 cortes con al menos una instrucción,
 * listas y textos con largo razonable (la tarjeta del barbero tiene que caber en pantalla),
 * números en rango, y sin comparación si no había análisis anterior.
 */
export function sanitizeHair(r: HairResult, hadBefore: boolean): HairResult {
  const list = (xs: string[], n: number, len: number) =>
    xs
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, n)
      .map((x) => cut(x, len));
  const cortes = r.cortes
    .map((c) => ({
      nombre: cut(c.nombre.trim(), 90),
      por_que: cut(c.por_que.trim(), 400),
      instrucciones_barbero: list(c.instrucciones_barbero, 8, 160),
      frase_para_pedirlo: cut(c.frase_para_pedirlo.trim(), 260),
      mantenimiento_semanas: clampInt(c.mantenimiento_semanas, 1, 16),
    }))
    .filter((c) => c.nombre && c.instrucciones_barbero.length > 0)
    .slice(0, 2);
  if (cortes.length === 0) throw new Error("La IA no devolvió cortes válidos");
  const barbaLargos = r.barba?.largos
    .filter((l) => l.zona.trim() && l.largo.trim())
    .slice(0, 6)
    .map((l) => ({ zona: cut(l.zona.trim(), 30), largo: cut(l.largo.trim(), 30) }));
  return {
    calidad_fotos: {
      ok: r.calidad_fotos.ok,
      problema: r.calidad_fotos.ok ? null : cut(r.calidad_fotos.problema ?? "", 400) || null,
    },
    analisis: {
      forma_cara: cut(r.analisis.forma_cara.trim(), 80),
      pelo: { ...r.analisis.pelo, notas: cut(r.analisis.pelo.notas.trim(), 500) },
      barba: r.analisis.barba
        ? {
            zonas_densas: list(r.analisis.barba.zonas_densas, 6, 40),
            zonas_menos_densas: list(r.analisis.barba.zonas_menos_densas, 6, 40),
          }
        : null,
    },
    cortes,
    barba: r.barba
      ? {
          estilo: cut(r.barba.estilo.trim(), 80),
          largos: barbaLargos ?? [],
          lineas: cut(r.barba.lineas.trim(), 200),
        }
      : null,
    peinado: {
      producto: cut(r.peinado.producto.trim(), 140),
      pasos: list(r.peinado.pasos, 6, 240),
      minutos: clampInt(r.peinado.minutos, 1, 30),
    },
    comparacion_antes_despues:
      hadBefore && r.comparacion_antes_despues?.trim()
        ? cut(r.comparacion_antes_despues.trim(), 600)
        : null,
    siguiente_paso: cut(r.siguiente_paso.trim(), 300),
  };
}

export const HairInputSchema = z
  .object({
    frontPath: z.string().max(200),
    profilePath: z.string().max(200).nullable().optional(),
    /** Lo que busca, en sus palabras ("dejarme crecer el pelo", "algo fácil de peinar"). */
    goal: z.string().trim().max(300).optional(),
  })
  .strict();

function mediaTypeOf(path: string): AiImage["mediaType"] {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export interface HairDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

const SELECT = {
  id: true,
  photoPaths: true,
  input: true,
  result: true,
  status: true,
  createdAt: true,
} as const;

/** POST /v1/hair: analiza en la misma petición (≈ 20-40 s) y guarda el resultado. */
export async function analyzeHair(deps: HairDeps, userId: string, raw: unknown) {
  const { db, storage } = deps;
  const parsed = HairInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("Falta la foto de tu cara de frente");
  const input = parsed.data;
  const paths = [input.frontPath, ...(input.profilePath ? [input.profilePath] : [])];
  if (paths.some((p) => !p.startsWith(`evaluations/${userId}/`))) throw badRequest("Foto inválida");
  await assertAiQuota(db, userId);

  const images: AiImage[] = [];
  for (const p of paths) {
    const bytes = await storage.download(p).catch(() => {
      throw badRequest("No se encontró la foto; vuelve a tomarla");
    });
    images.push({ mediaType: mediaTypeOf(p), base64: Buffer.from(bytes).toString("base64") });
  }
  // La foto de frente del último análisis sirve de "antes".
  const before = await db.evaluation.findFirst({
    where: { userId, type: "HAIR_BEARD", status: "READY" },
    orderBy: { createdAt: "desc" },
    select: { id: true, photoPaths: true, createdAt: true, result: true },
  });
  if (before?.photoPaths[0]) {
    const bytes = await storage.download(before.photoPaths[0]).catch(() => null);
    if (bytes)
      images.push({
        mediaType: mediaTypeOf(before.photoPaths[0]),
        base64: Buffer.from(bytes).toString("base64"),
      });
    else before.photoPaths = [];
  }
  const hasBefore = !!before?.photoPaths[0];

  const ctx = await buildContext(db, userId);
  const row = await db.evaluation.create({
    data: {
      userId,
      type: "HAIR_BEARD",
      photoPaths: paths,
      input: { goal: input.goal ?? null, beforeId: hasBefore ? before!.id : null },
      status: "PROCESSING",
      promptVersion: HAIR_BEARD_VERSION,
    },
  });
  const prevCut = hasBefore ? (before!.result as HairResult | null)?.cortes[0]?.nombre : null;
  const instruction = [
    `Fotos en orden: 1) cara de frente${input.profilePath ? ", 2) cara de perfil" : ""}${
      hasBefore
        ? `, ${input.profilePath ? 3 : 2}) ANTES: cara de frente del ${before!.createdAt.toISOString().slice(0, 10)}${prevCut ? ` (ahí se recomendó: ${prevCut})` : ""}`
        : ""
    }.`,
    `Lo que busca: ${input.goal || "no lo dijo"}.`,
  ].join(" ");

  let result: HairResult;
  try {
    const out = await runStructured(deps.ai(), {
      task: "hair_beard",
      promptVersion: HAIR_BEARD_VERSION,
      userId,
      system: HAIR_BEARD_SYSTEM,
      contextBlocks: ctx.blocks,
      images,
      instruction,
      schema: HairSchema,
      effort: "low",
      maxTokens: 4000,
    });
    result = sanitizeHair(out, hasBefore);
  } catch (err) {
    await db.evaluation.update({ where: { id: row.id }, data: { status: "ERROR" } });
    if (err instanceof AiRefusalError)
      throw new HttpError(
        422,
        "ai_refused",
        "La IA no pudo analizar estas fotos. Prueba con otras.",
      );
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, "ai_failed", "No se pudo analizar ahora. Intenta de nuevo.");
  }
  await db.evaluation.update({
    where: { id: row.id },
    data: { status: "READY", result, verdict: result.cortes[0]!.nombre.slice(0, 90) },
  });
  return getHair(db, storage, userId, row.id);
}

/** Detalle con fotos firmadas y, si hubo, la foto "antes" para comparar. */
export async function getHair(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const e = await db.evaluation.findFirst({
    where: { id, userId, type: "HAIR_BEARD" },
    select: SELECT,
  });
  if (!e) throw notFound();
  const beforeId = (e.input as { beforeId?: string | null } | null)?.beforeId ?? null;
  const before = beforeId
    ? await db.evaluation.findFirst({
        where: { id: beforeId, userId, type: "HAIR_BEARD" },
        select: { id: true, photoPaths: true, createdAt: true },
      })
    : null;
  const urls = await storage.createSignedReadUrls(
    [...e.photoPaths, ...(before?.photoPaths.slice(0, 1) ?? [])],
    3600,
  );
  return {
    id: e.id,
    status: e.status,
    createdAt: e.createdAt,
    goal: (e.input as { goal?: string | null } | null)?.goal ?? null,
    result: e.result as HairResult | null,
    frontUrl: urls.get(e.photoPaths[0]!) ?? null,
    profileUrl: e.photoPaths[1] ? (urls.get(e.photoPaths[1]) ?? null) : null,
    before: before
      ? {
          id: before.id,
          createdAt: before.createdAt,
          frontUrl: urls.get(before.photoPaths[0]!) ?? null,
        }
      : null,
  };
}

/** Historial: análisis listos, del más nuevo al más viejo. */
export async function listHair(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.evaluation.findMany({
    where: { userId, type: "HAIR_BEARD", status: "READY" },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { id: true, photoPaths: true, verdict: true, createdAt: true },
  });
  const urls = rows.length
    ? await storage.createSignedReadUrls(
        rows.map((r) => r.photoPaths[0]!),
        3600,
      )
    : new Map<string, string>();
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    cut: r.verdict,
    frontUrl: urls.get(r.photoPaths[0]!) ?? null,
  }));
}

/** Borra un análisis y sus fotos. */
export async function deleteHair(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const e = await db.evaluation.findFirst({
    where: { id, userId, type: "HAIR_BEARD" },
    select: { id: true, photoPaths: true },
  });
  if (!e) throw notFound();
  await db.evaluation.delete({ where: { id: e.id } });
  await storage.deleteObjects(e.photoPaths).catch((err) => console.error("hair delete", err));
}

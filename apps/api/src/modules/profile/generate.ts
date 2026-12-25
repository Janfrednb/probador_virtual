import type { Prisma, PrismaClient, StyleProfile } from "@prisma/client";
import { z } from "zod";
import { StyleProfileUpdateSchema } from "@pv/shared";
import { StyleProfileSchema, type StyleProfileResult } from "@pv/shared/ai";
import { HttpError, badRequest } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { profileText } from "../ai/context.ts";
import { STYLE_PROFILE_SYSTEM, STYLE_PROFILE_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps, type AiImage } from "../ai/service.ts";
import { AiQuotaError, assertAiQuota } from "../ai/usage.ts";
import { PermanentJobError, enqueue } from "../jobs/queue.ts";
import { withIds } from "./service.ts";

export const PROFILE_JOB = "profile.generate";

/** Bloques que se aceptan por separado en la pantalla del perfil (2.9). */
export const PROFILE_BLOCKS = [
  "colores",
  "estilo",
  "prioridades",
  "reglas",
  "proporciones",
  "cara",
] as const;
export type ProfileBlock = (typeof PROFILE_BLOCKS)[number];

const PHOTO_ORDER = ["BODY_FRONT", "BODY_SIDE", "FACE_FRONT", "FACE_PROFILE"] as const;
const PHOTO_LABEL: Record<(typeof PHOTO_ORDER)[number], string> = {
  BODY_FRONT: "cuerpo de frente",
  BODY_SIDE: "cuerpo de lado",
  FACE_FRONT: "cara de frente",
  FACE_PROFILE: "cara de perfil",
};

/**
 * Palabras que el perfil nunca debe usar (doc 4.1: proporciones y cortes, nunca el cuerpo).
 * Sin "peso" suelto ni "delgado": aparecen en telas ("buen peso", "punto delgado").
 */
export const BODY_TALK =
  /\b(gord\w*|grasa|barriga|panza|kilos?|adelgaz\w*|disimul\w*|defectos?|sobrepeso|obes\w*|bajar de peso|subir de peso|rollitos?|michelines?)\b/i;

/** Frases del resultado que hablan del cuerpo en vez de cortes (vacío si está limpio). */
export function bodyTalk(result: StyleProfileResult): string[] {
  const texts: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") texts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(result);
  return texts.filter((t) => BODY_TALK.test(t));
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const HEX = /^#?[0-9a-fA-F]{6}$/;

/**
 * Lleva la respuesta de la IA a la forma editable (la misma del editor manual de la 1.9),
 * recortando largos y quitando colores con hex inválido para que siempre se pueda guardar.
 */
export function normalizeProfile(r: StyleProfileResult) {
  const editable = StyleProfileUpdateSchema.parse({
    targetStyle: cut(r.estilo_objetivo.trim(), 300),
    priorities: r.prioridades.map((p) => cut(p.trim(), 160)).slice(0, 3),
    palette: r.colorimetria.paleta
      .filter((c) => HEX.test(c.hex.trim()))
      .slice(0, 16)
      .map((c) => ({
        nombre: cut(c.nombre.trim() || "color", 40),
        hex: c.hex.trim(),
        uso: cut(c.uso.trim(), 160),
      })),
    avoid: r.colorimetria.evitar
      .filter((c) => HEX.test(c.hex.trim()))
      .slice(0, 8)
      .map((c) => ({
        nombre: cut(c.nombre.trim() || "color", 40),
        hex: c.hex.trim(),
        motivo: cut(c.motivo.trim(), 160),
      })),
    subtone: r.colorimetria.subtono,
    contrast: r.colorimetria.contraste,
    rules: r.reglas
      .filter((x) => x.texto.trim())
      .slice(0, 20)
      .map((x, i) => ({
        id: `r${i + 1}`,
        tipo: x.tipo,
        params: x.params.slice(0, 4).map((p) => ({
          clave: cut(p.clave.trim() || "dato", 30),
          valor: cut(p.valor.trim(), 80),
        })),
        texto: cut(x.texto.trim(), 200),
        activa: true,
      })),
  });
  return {
    ...editable,
    colorConfidence: r.colorimetria.confianza,
    lightNote: r.colorimetria.nota_luz.trim() || null,
    proportions: {
      observaciones: r.proporciones.observaciones,
      recomendaciones: r.proporciones.recomendaciones,
    },
    faceShape: r.forma_cara.forma,
    faceConfidence: r.forma_cara.confianza,
    faceImplications: r.forma_cara.implicaciones,
    summary: cut(r.resumen_contexto.trim(), 700),
    nextStep: r.siguiente_paso.trim(),
    photoQuality: r.calidad_fotos,
  };
}
export type ProfileProposal = ReturnType<typeof normalizeProfile>;

/** Últimas fotos por tipo, en el orden de PHOTO_ORDER. */
async function latestPhotos(db: PrismaClient, userId: string) {
  const rows = await db.bodyPhoto.findMany({
    where: { userId },
    orderBy: { takenAt: "desc" },
    select: { type: true, storagePath: true },
  });
  return PHOTO_ORDER.flatMap((t) => {
    const p = rows.find((r) => r.type === t);
    return p ? [p] : [];
  });
}

/** POST /v1/profile/generate: revisa fotos y tope, y encola la generación. */
export async function requestGeneration(db: PrismaClient, userId: string) {
  const photos = await latestPhotos(db, userId);
  const types = new Set(photos.map((p) => p.type));
  if (!types.has("BODY_FRONT") || !types.has("FACE_FRONT")) {
    throw new HttpError(
      409,
      "photos_missing",
      "Toma primero al menos la foto de cuerpo de frente y la de cara de frente.",
    );
  }
  await assertAiQuota(db, userId);
  const current = await db.profileGeneration.findUnique({ where: { userId } });
  if (current?.status === "PENDING" || current?.status === "PROCESSING") return draftView(current);
  const gen = await db.profileGeneration.upsert({
    where: { userId },
    create: { userId },
    update: { status: "PENDING", error: null },
  });
  await enqueue(db, {
    type: PROFILE_JOB,
    key: `${PROFILE_JOB}:${userId}`,
    payload: { userId },
    userId,
  });
  return draftView(gen);
}

function mediaTypeOf(path: string): AiImage["mediaType"] {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

export interface ProfileDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

/** Trabajo profile.generate. Si la persona aún no tenía perfil, se aplica completo. */
export async function generateProfile(deps: ProfileDeps, userId: string): Promise<void> {
  const { db } = deps;
  await db.profileGeneration.update({ where: { userId }, data: { status: "PROCESSING" } });
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const photos = await latestPhotos(db, userId);
  const images = await Promise.all(
    photos.map(async (p) => ({
      mediaType: mediaTypeOf(p.storagePath),
      base64: Buffer.from(await deps.storage.download(p.storagePath)).toString("base64"),
    })),
  );
  const base = [
    profileText({ ...user, styleProfile: null }),
    "",
    `Fotos adjuntas, en este orden: ${photos.map((p) => PHOTO_LABEL[p.type]).join(", ")}.`,
  ].join("\n");

  let result: StyleProfileResult | null = null;
  let feedback = "";
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    let r: StyleProfileResult;
    try {
      r = await runStructured(deps.ai(), {
        task: "style_profile",
        promptVersion: STYLE_PROFILE_VERSION,
        userId,
        system: STYLE_PROFILE_SYSTEM,
        images,
        instruction: base + feedback,
        schema: StyleProfileSchema,
        effort: "medium",
        maxTokens: 8000,
      });
    } catch (err) {
      if (err instanceof AiRefusalError || err instanceof AiQuotaError)
        throw new PermanentJobError(err.message);
      throw err;
    }
    const bad = bodyTalk(r);
    if (bad.length === 0) result = r;
    else
      feedback = `\n\nTu propuesta anterior habló del cuerpo en vez de cortes en estas frases; reescríbelas solo con proporciones y cortes:\n${bad.map((b) => `- ${b}`).join("\n")}`;
  }
  if (!result) throw new Error("el perfil mencionaba el cuerpo en vez de cortes");

  // Se guarda el resultado, se aplica si no había perfil y solo entonces queda READY:
  // quien espera el READY ya encuentra el perfil aplicado.
  await db.profileGeneration.update({
    where: { userId },
    data: {
      result: result as unknown as Prisma.InputJsonValue,
      aiVersion: STYLE_PROFILE_VERSION,
      error: null,
    },
  });
  const existing = await db.styleProfile.findUnique({
    where: { userId },
    select: { targetStyle: true, priorities: true, editedByUser: true },
  });
  // Sin perfil (o solo con los gustos de "Mis pintas favoritas"): se aplica la propuesta entera.
  const empty =
    !existing ||
    (!existing.editedByUser && existing.targetStyle === "" && existing.priorities.length === 0);
  if (empty) await acceptBlocks(db, userId, { blocks: [...PROFILE_BLOCKS] });
  await db.profileGeneration.update({ where: { userId }, data: { status: "READY" } });
}

export async function giveUpGeneration(db: PrismaClient, userId: string, reason?: string) {
  await db.profileGeneration.updateMany({
    where: { userId },
    data: {
      status: "ERROR",
      error: reason ?? "No se pudo generar el perfil. Intenta de nuevo en un rato.",
    },
  });
}

function draftView(g: { status: string; error: string | null; result: unknown; updatedAt: Date }) {
  const parsed = g.result ? StyleProfileSchema.safeParse(g.result) : null;
  return {
    status: g.status,
    error: g.error,
    updatedAt: g.updatedAt,
    proposal: parsed?.success ? normalizeProfile(parsed.data) : null,
  };
}

/** GET /v1/profile/draft → última propuesta (o null si nunca se generó). */
export async function getDraft(db: PrismaClient, userId: string) {
  const g = await db.profileGeneration.findUnique({ where: { userId } });
  return g ? draftView(g) : null;
}

interface StoredColorimetry {
  [k: string]: unknown;
}

/**
 * Pasa bloques de la propuesta al perfil. Si se aceptan todos, el perfil vuelve a ser
 * "de la IA" (editedByUser = false); si solo algunos, sigue marcado como editado.
 */
export async function acceptBlocks(db: PrismaClient, userId: string, raw: unknown) {
  const body = z
    .object({ blocks: z.array(z.enum(PROFILE_BLOCKS)).min(1) })
    .strict()
    .safeParse(raw);
  if (!body.success) throw badRequest("Indica qué bloques aceptar");
  const g = await db.profileGeneration.findUnique({ where: { userId } });
  const parsed = g?.result ? StyleProfileSchema.safeParse(g.result) : null;
  if (!parsed?.success) throw badRequest("No hay una propuesta lista para aceptar");
  const p = normalizeProfile(parsed.data);
  const blocks = new Set(body.data.blocks);

  const current: StyleProfile | null = await db.styleProfile.findUnique({ where: { userId } });
  const prevProportions = (current?.proportions ?? {}) as Record<string, unknown>;
  const data: Prisma.StyleProfileUpdateInput = {
    summary: p.summary,
    aiVersion: g!.aiVersion,
  };
  if (blocks.has("colores"))
    data.colorimetry = {
      ...((current?.colorimetry ?? {}) as StoredColorimetry),
      subtono: p.subtone,
      contraste: p.contrast,
      paleta: p.palette,
      evitar: p.avoid,
      confianza: p.colorConfidence,
      nota_luz: p.lightNote,
    } as Prisma.InputJsonValue;
  if (blocks.has("estilo")) data.targetStyle = p.targetStyle;
  if (blocks.has("prioridades")) data.priorities = p.priorities;
  if (blocks.has("reglas")) data.rules = withIds(p.rules ?? []) as unknown as Prisma.InputJsonValue;
  const proportions = { ...prevProportions };
  if (blocks.has("proporciones")) Object.assign(proportions, p.proportions);
  if (blocks.has("cara")) {
    data.faceShape = p.faceShape;
    proportions.implicaciones_cara = p.faceImplications;
  }
  if (blocks.has("proporciones") || blocks.has("cara"))
    data.proportions = proportions as Prisma.InputJsonValue;
  data.editedByUser =
    blocks.size === PROFILE_BLOCKS.length ? false : (current?.editedByUser ?? false);

  await db.styleProfile.upsert({
    where: { userId },
    update: data,
    create: {
      userId,
      targetStyle: (data.targetStyle as string | undefined) ?? "",
      priorities: (data.priorities as string[] | undefined) ?? [],
      rules: (data.rules as Prisma.InputJsonValue | undefined) ?? [],
      colorimetry: (data.colorimetry as Prisma.InputJsonValue | undefined) ?? {},
      proportions: proportions as Prisma.InputJsonValue,
      faceShape: (data.faceShape as string | undefined) ?? null,
      summary: p.summary,
      aiVersion: g!.aiVersion,
      editedByUser: blocks.size !== PROFILE_BLOCKS.length,
    },
  });
}

import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient, StyleProfile } from "@prisma/client";
import { StyleProfileUpdateSchema, type ProfileRule } from "@pv/shared";
import { notFound } from "../../lib/errors.ts";

/**
 * Perfil de estilo (1.9). En la base se guarda con la forma de la IA (Fase 2):
 *   colorimetry = { subtono, contraste, paleta[], evitar[], confianza?, nota_luz? }
 *   rules       = [{ id, tipo, params[], texto, activa }]
 * Al editar a mano se conservan los campos que solo pone la IA (confianza, nota_luz).
 */

interface Colorimetry {
  subtono: string | null;
  contraste: string | null;
  paleta: { nombre: string; hex: string; uso: string }[];
  evitar: { nombre: string; hex: string; motivo: string }[];
  confianza?: number | null;
  nota_luz?: string | null;
}

type StoredRule = ProfileRule & { id: string };

const EMPTY_PROPORTIONS = { observaciones: [], recomendaciones: [] };

function toView(p: StyleProfile) {
  const c = p.colorimetry as unknown as Colorimetry;
  return {
    targetStyle: p.targetStyle,
    priorities: p.priorities,
    palette: c.paleta ?? [],
    avoid: c.evitar ?? [],
    subtone: c.subtono ?? null,
    contrast: c.contraste ?? null,
    colorConfidence: c.confianza ?? null,
    lightNote: c.nota_luz ?? null,
    rules: (p.rules as unknown as StoredRule[]) ?? [],
    faceShape: p.faceShape,
    proportions: p.proportions,
    summary: p.summary,
    editedByUser: p.editedByUser,
    aiVersion: p.aiVersion,
    updatedAt: p.updatedAt,
  };
}
export type ProfileView = ReturnType<typeof toView>;

/** Asigna id a las reglas nuevas, sin repetir los existentes. */
export function withIds(rules: ProfileRule[]): StoredRule[] {
  const used = new Set(rules.flatMap((r) => (r.id ? [r.id] : [])));
  return rules.map((r) => {
    if (r.id) return r as StoredRule;
    let id: string;
    do id = `r${randomBytes(3).toString("hex")}`;
    while (used.has(id));
    used.add(id);
    return { ...r, id };
  });
}

export async function getProfile(db: PrismaClient, userId: string): Promise<ProfileView | null> {
  const p = await db.styleProfile.findUnique({ where: { userId } });
  return p ? toView(p) : null;
}

/**
 * Guarda cambios. `replace` (PUT): lo que no venga queda vacío; crea el perfil si no existe.
 * Parcial (PATCH): solo cambia lo que viene; 404 si aún no hay perfil.
 */
export async function saveProfile(
  db: PrismaClient,
  userId: string,
  raw: unknown,
  mode: "replace" | "patch",
) {
  const input = StyleProfileUpdateSchema.parse(raw);
  const current = await db.styleProfile.findUnique({ where: { userId } });
  if (!current && mode === "patch") throw notFound("Aún no tienes perfil de estilo");

  const prev = (current?.colorimetry as unknown as Colorimetry | undefined) ?? null;
  const pick = <T>(v: T | undefined, old: T, empty: T): T =>
    v !== undefined ? v : mode === "patch" ? old : empty;

  const colorimetry: Colorimetry = {
    ...(prev ?? {}),
    subtono: pick(input.subtone, prev?.subtono ?? null, null),
    contraste: pick(input.contrast, prev?.contraste ?? null, null),
    paleta: pick(input.palette, prev?.paleta ?? [], []),
    evitar: pick(input.avoid, prev?.evitar ?? [], []),
  };
  const data = {
    targetStyle: pick(input.targetStyle, current?.targetStyle ?? "", ""),
    priorities: pick(input.priorities, current?.priorities ?? [], []),
    rules: withIds(
      pick(input.rules, (current?.rules as unknown as StoredRule[]) ?? [], []),
    ) as unknown as Prisma.InputJsonValue,
    colorimetry: colorimetry as unknown as Prisma.InputJsonValue,
    editedByUser: true,
  };

  const saved = await db.styleProfile.upsert({
    where: { userId },
    create: { userId, proportions: EMPTY_PROPORTIONS, ...data },
    update: data,
  });
  return toView(saved);
}

export async function deleteProfile(db: PrismaClient, userId: string) {
  const { count } = await db.styleProfile.deleteMany({ where: { userId } });
  if (!count) throw notFound("Aún no tienes perfil de estilo");
}

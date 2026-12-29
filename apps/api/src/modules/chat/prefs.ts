import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { badRequest, notFound } from "../../lib/errors.ts";

/**
 * Preferencias que la persona fija hablando con la IA (User.aiPrefs):
 * - notes: cosas que la IA debe recordar ("no me gustan los cuellos tortuga");
 * - avoidPairs: dos prendas que no se combinan nunca (por id: sobreviven a un cambio de código);
 * - maxRepeat: en cuántas pintas de una tanda del probador puede salir la misma prenda
 *   (los zapatos y accesorios no cuentan: suele haber pocos).
 * Entran al PERFIL de todas las tareas de IA y el código las hace cumplir.
 */

export const DEFAULT_MAX_REPEAT = 2;
export const MAX_NOTES = 30;

const PrefsSchema = z.object({
  notes: z
    .array(z.object({ id: z.string(), text: z.string(), at: z.string() }))
    .catch([])
    .default([]),
  avoidPairs: z
    .array(z.object({ id: z.string(), a: z.string(), b: z.string() }))
    .catch([])
    .default([]),
  maxRepeat: z.number().int().min(1).max(4).catch(DEFAULT_MAX_REPEAT).default(DEFAULT_MAX_REPEAT),
});
export type AiPrefs = z.output<typeof PrefsSchema>;

export function readPrefs(raw: unknown): AiPrefs {
  const r = PrefsSchema.safeParse(raw ?? {});
  return r.success ? r.data : { notes: [], avoidPairs: [], maxRepeat: DEFAULT_MAX_REPEAT };
}

export async function loadPrefs(db: PrismaClient, userId: string): Promise<AiPrefs> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { aiPrefs: true } });
  return readPrefs(u?.aiPrefs);
}

async function savePrefs(db: PrismaClient, userId: string, prefs: AiPrefs) {
  await db.user.update({
    where: { id: userId },
    data: { aiPrefs: prefs as unknown as Prisma.InputJsonValue },
  });
}

export async function addNote(db: PrismaClient, userId: string, text: string) {
  const prefs = await loadPrefs(db, userId);
  const clean = text.trim().slice(0, 200);
  if (!clean || prefs.notes.some((n) => n.text.toLowerCase() === clean.toLowerCase())) return prefs;
  prefs.notes = [
    ...prefs.notes,
    { id: randomUUID().slice(0, 8), text: clean, at: new Date().toISOString().slice(0, 10) },
  ].slice(-MAX_NOTES);
  await savePrefs(db, userId, prefs);
  return prefs;
}

export async function addAvoidPair(db: PrismaClient, userId: string, a: string, b: string) {
  const prefs = await loadPrefs(db, userId);
  const same = (p: { a: string; b: string }) =>
    (p.a === a && p.b === b) || (p.a === b && p.b === a);
  if (a === b || prefs.avoidPairs.some(same)) return prefs;
  prefs.avoidPairs = [...prefs.avoidPairs, { id: randomUUID().slice(0, 8), a, b }];
  await savePrefs(db, userId, prefs);
  return prefs;
}

export async function setMaxRepeat(db: PrismaClient, userId: string, n: number) {
  const prefs = await loadPrefs(db, userId);
  prefs.maxRepeat = Math.min(4, Math.max(1, Math.round(n)));
  await savePrefs(db, userId, prefs);
  return prefs;
}

const PatchSchema = z
  .object({
    removeNote: z.string().max(20).optional(),
    removePair: z.string().max(20).optional(),
    maxRepeat: z.number().int().min(1).max(4).optional(),
  })
  .strict();

/** PATCH /v1/chat/prefs: quitar una nota o un par, o cambiar la variedad. */
export async function patchPrefs(db: PrismaClient, userId: string, raw: unknown) {
  const body = PatchSchema.safeParse(raw);
  if (!body.success) throw badRequest("Cambio inválido");
  const prefs = await loadPrefs(db, userId);
  const { removeNote, removePair, maxRepeat } = body.data;
  if (removeNote) {
    if (!prefs.notes.some((n) => n.id === removeNote)) throw notFound();
    prefs.notes = prefs.notes.filter((n) => n.id !== removeNote);
  }
  if (removePair) {
    if (!prefs.avoidPairs.some((p) => p.id === removePair)) throw notFound();
    prefs.avoidPairs = prefs.avoidPairs.filter((p) => p.id !== removePair);
  }
  if (maxRepeat) prefs.maxRepeat = maxRepeat;
  await savePrefs(db, userId, prefs);
  return prefs;
}

/** Las prefs como reglas del generador (las de pares se revisan por id de prenda). */
export function pairRules(prefs: AiPrefs) {
  return prefs.avoidPairs.map((p) => ({
    id: `par-${p.id}`,
    tipo: "no_combinar_prendas",
    params: [
      { clave: "a", valor: p.a },
      { clave: "b", valor: p.b },
    ],
    texto: "No combinar estas dos prendas",
    activa: true,
  }));
}

/** Texto para el PERFIL (con códigos actuales; los pares de prendas borradas se omiten). */
export function prefsText(prefs: AiPrefs, codeOf: Map<string, string>): string[] {
  const lines: string[] = [];
  if (prefs.notes.length > 0)
    lines.push("Lo que pidió en el chat (respétalo):", ...prefs.notes.map((n) => `- ${n.text}`));
  const pairs = prefs.avoidPairs.flatMap((p) => {
    const a = codeOf.get(p.a);
    const b = codeOf.get(p.b);
    return a && b ? [`${a} con ${b}`] : [];
  });
  if (pairs.length > 0) lines.push(`Nunca combinar: ${pairs.sort().join("; ")}`);
  lines.push(
    `Variedad: una misma prenda (salvo zapatos y accesorios) en máximo ${prefs.maxRepeat} pintas de una misma tanda.`,
  );
  return lines;
}

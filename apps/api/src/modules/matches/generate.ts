import { loadPrefs, pairRules } from "../chat/prefs.ts";
import { z } from "zod";
import type { Occasion, PrismaClient } from "@prisma/client";
import {
  MATCH_BATCH,
  MATCH_CLIMATE_LABELS,
  MATCH_OCCASION_LABELS,
  filterKey,
  outfitSignature,
  type GarmentCategory,
  type MatchFilters,
} from "@pv/shared";
import { buildContext } from "../ai/context.ts";
import { MATCHES_SYSTEM, MATCHES_VERSION } from "../ai/prompts.ts";
import { runStructured, type AiDeps } from "../ai/service.ts";
import { ensureOutfit } from "../outfits/outfits.ts";
import { computeAffinity, summarizeAffinity } from "./affinity.ts";
import {
  breaksRules,
  closetGap,
  generateCandidates,
  isForgotten,
  type Candidate,
  type MatchGarment,
  type MatchRule,
} from "./candidates.ts";
import { loadSwipeSamples } from "./tastes.ts";

export const MATCH_JOB = "matches.generate";
export const matchJobKey = (userId: string, f: MatchFilters) =>
  `${MATCH_JOB}:${userId}:${filterKey(f)}`;

/** Candidatos que ve la IA por tanda (doc 04 §4.5: elige 10 entre los 30 mejores). */
export const CANDIDATES_FOR_AI = 30;

/** Lo que devuelve la IA. Sin .transform(): el esquema se envía como JSON Schema. */
export const MatchesResultSchema = z.object({
  outfits: z.array(
    z.object({
      candidato: z.number().int(),
      prendas: z.array(z.string()),
      nombre: z.string(),
      por_que: z.string(),
      protagonista: z.string(),
      cambio: z.string(),
    }),
  ),
});
export type MatchesResult = z.infer<typeof MatchesResultSchema>;

export interface Pick {
  garments: MatchGarment[];
  signature: string;
  score: number;
  name: string | null;
  explanation: string | null;
  protagonist: string | null;
  swapNote: string | null;
  source: "ai" | "rules";
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, n) : null;
};

/** Pinta completa: arriba + abajo o vestido; un solo pantalón y un par de zapatos. */
export function isComplete(gs: MatchGarment[], needShoes: boolean): boolean {
  const n = (c: GarmentCategory) => gs.filter((g) => g.category === c).length;
  const base =
    (n("TOP") >= 1 && n("BOTTOM") === 1 && n("DRESS") === 0) ||
    (n("DRESS") === 1 && n("BOTTOM") === 0);
  return (
    base &&
    n("SHOES") <= 1 &&
    (!needShoes || n("SHOES") === 1) &&
    n("TOP") <= 2 &&
    n("OUTERWEAR") <= 1 &&
    gs.length <= 7
  );
}

/**
 * Revisa lo que eligió la IA contra los candidatos: códigos que existen, máximo una prenda
 * cambiada, pinta completa, reglas, firmas no vistas y sin repetir. Lo inválido se descarta.
 */
export function validatePicks(
  result: MatchesResult,
  ctx: {
    candidates: Candidate[];
    inventory: Map<string, MatchGarment>;
    exclude: Set<string>;
    rules: MatchRule[];
    needShoes: boolean;
    forgotten: boolean;
    now: Date;
  },
): { picks: Pick[]; problems: string[] } {
  const byLower = new Map([...ctx.inventory].map(([c, g]) => [c.toLowerCase(), g]));
  const seen = new Set<string>();
  const picks: Pick[] = [];
  const problems: string[] = [];
  for (const o of result.outfits) {
    const cand = ctx.candidates[o.candidato - 1];
    if (!cand) {
      problems.push(`El candidato ${o.candidato} no existe.`);
      continue;
    }
    const codes = [...new Set(o.prendas.map((c) => c.replace(/\s+/g, "")))];
    const unknown = codes.filter((c) => !byLower.has(c.toLowerCase()));
    if (unknown.length > 0) {
      problems.push(`${unknown.join(", ")} no está en el INVENTARIO.`);
      continue;
    }
    const gs = codes.map((c) => byLower.get(c.toLowerCase())!);
    const before = new Set(cand.garments.map((g) => g.id));
    const after = new Set(gs.map((g) => g.id));
    const removed = [...before].filter((id) => !after.has(id)).length;
    const added = [...after].filter((id) => !before.has(id)).length;
    if (removed > 1 || added > 1) {
      problems.push(`Candidato ${o.candidato}: cambió más de una prenda.`);
      continue;
    }
    if (!isComplete(gs, ctx.needShoes) || breaksRules(gs, ctx.rules)) {
      problems.push(`Candidato ${o.candidato}: la pinta quedó incompleta o rompe una regla.`);
      continue;
    }
    if (ctx.forgotten && !gs.some((g) => isForgotten(g, ctx.now))) continue;
    const signature = outfitSignature(gs.map((g) => g.code));
    if (ctx.exclude.has(signature) || seen.has(signature)) continue;
    seen.add(signature);
    const protagonist = byLower.get(o.protagonista.replace(/\s+/g, "").toLowerCase());
    picks.push({
      garments: gs,
      signature,
      score: cand.score,
      name: clip(o.nombre, 40),
      explanation: clip(o.por_que, 200),
      protagonist: protagonist && after.has(protagonist.id) ? protagonist.code : null,
      swapNote: added + removed > 0 ? clip(o.cambio, 200) : null,
      source: "ai",
    });
  }
  return { picks, problems };
}

/** Prendas que no cuentan para la variedad: suele haber pocas y repetirlas no cansa. */
const FREE_REPEAT = new Set(["SHOES", "ACCESSORY"]);

/**
 * Variedad (pedido en el chat: "me muestra la misma prenda en 3 pintas"): en orden, deja solo
 * las pintas cuyas prendas no pasen de `max` apariciones (contando las de `used`, lo que ya
 * está en la pila sin votar). Zapatos y accesorios no cuentan.
 */
export function limitRepeats<T extends { garments: MatchGarment[] }>(
  picks: T[],
  max: number,
  used: Map<string, number> = new Map(),
): T[] {
  const count = new Map(used);
  const out: T[] = [];
  for (const p of picks) {
    const counted = p.garments.filter((g) => !FREE_REPEAT.has(g.category));
    if (counted.some((g) => (count.get(g.id) ?? 0) >= max)) continue;
    for (const g of counted) count.set(g.id, (count.get(g.id) ?? 0) + 1);
    out.push(p);
  }
  return out;
}

/** Instrucción con filtros, votos y candidatos (va después de PERFIL e INVENTARIO). */
export function matchesInstruction(
  filters: MatchFilters,
  candidates: Candidate[],
  tastes: { gusta: string[]; noGusta: string[] },
  want: number,
  now: Date,
  maxRepeat = 2,
): string {
  const f = [
    filters.occasion ? `ocasión: ${MATCH_OCCASION_LABELS[filters.occasion].toLowerCase()}` : null,
    filters.climate ? `clima: ${MATCH_CLIMATE_LABELS[filters.climate].toLowerCase()}` : null,
    filters.rain ? "lluvia" : null,
    filters.forgotten ? "no uso hace rato (prendas marcadas con *)" : null,
  ].filter(Boolean);
  return [
    `FILTROS: ${f.length > 0 ? f.join(", ") : "ninguno (día a día)"}`,
    "",
    "VOTOS EN EL PROBADOR",
    `Le gustó: ${tastes.gusta.length > 0 ? tastes.gusta.join("; ") : "(aún nada)"}`,
    `No le gustó: ${tastes.noGusta.length > 0 ? tastes.noGusta.join("; ") : "(aún nada)"}`,
    "",
    "CANDIDATOS",
    ...candidates.map(
      (c, i) =>
        `${i + 1}. ${c.garments
          .map((g) => `${g.code}${filters.forgotten && isForgotten(g, now) ? "*" : ""}`)
          .join(" + ")}`,
    ),
    "",
    `Elige hasta ${want} pintas en "outfits", en el orden en que se las mostrarías.`,
    `Variedad: cada prenda (salvo zapatos y accesorios) en máximo ${maxRepeat} de las pintas que elijas. Prefiere devolver menos a repetir.`,
  ].join("\n");
}

const OCCASION: Record<string, Occasion> = {
  ESTUDIO: "ESTUDIO",
  CLIENTES: "CLIENTES",
  SALIDA: "SALIDA",
  CASUAL: "CASUAL",
  EVENTO: "EVENTO",
  DEPORTE: "DEPORTE",
};

export interface MatchDeps {
  db: PrismaClient;
  ai: () => AiDeps;
}

/** Prendas activas con código, en el formato del generador. */
export async function loadMatchGarments(db: PrismaClient, userId: string): Promise<MatchGarment[]> {
  const rows = await db.garment.findMany({
    where: { userId, status: "ACTIVE", code: { not: null }, category: { not: null } },
    select: {
      id: true,
      code: true,
      category: true,
      subcategory: true,
      primaryColor: true,
      pattern: true,
      fabric: true,
      formality: true,
      seasons: true,
      lastWornAt: true,
    },
  });
  return rows.map((g) => ({ ...g, code: g.code!, category: g.category! }));
}

/** Reglas del perfil y colores a evitar cerca de la cara. */
export async function loadStyleConstraints(db: PrismaClient, userId: string) {
  const profile = await db.styleProfile.findUnique({
    where: { userId },
    select: { rules: true, colorimetry: true },
  });
  const rules = (Array.isArray(profile?.rules) ? profile.rules : []) as unknown as MatchRule[];
  const evitar = (profile?.colorimetry as { evitar?: { nombre?: string }[] } | null)?.evitar;
  const avoidColors = (Array.isArray(evitar) ? evitar : []).flatMap((c) =>
    typeof c?.nombre === "string" && c.nombre ? [c.nombre] : [],
  );
  const prefs = await loadPrefs(db, userId);
  return {
    rules: [
      ...rules.filter((r) => r && typeof r.tipo === "string" && Array.isArray(r.params)),
      ...(pairRules(prefs) as MatchRule[]),
    ],
    avoidColors,
    maxRepeat: prefs.maxRepeat,
  };
}

/**
 * Trabajo matches.generate: arma una tanda de tarjetas para unos filtros. Si la IA no está
 * disponible (tope diario, rechazo, falla), la tanda sale igual con el orden del código y sin
 * explicación: la pila nunca se queda esperando a la IA.
 */
export async function generateDeck(
  deps: MatchDeps,
  userId: string,
  filters: MatchFilters,
  opts: { now?: Date; seed?: number } = {},
): Promise<{ created: number; source: "ai" | "rules" | "none" }> {
  const { db } = deps;
  const now = opts.now ?? new Date();
  const key = filterKey(filters);
  await db.matchDeck.upsert({
    where: { userId_filterKey: { userId, filterKey: key } },
    update: { status: "PROCESSING", error: null },
    create: { userId, filterKey: key, status: "PROCESSING" },
  });

  const garments = await loadMatchGarments(db, userId);
  if (closetGap(garments)) {
    await db.matchDeck.update({
      where: { userId_filterKey: { userId, filterKey: key } },
      data: { status: "READY", exhausted: true },
    });
    return { created: 0, source: "none" };
  }
  const { rules, avoidColors, maxRepeat } = await loadStyleConstraints(db, userId);
  const samples = await loadSwipeSamples(db, userId);
  const affinity = computeAffinity(samples, now);

  // Fuera: lo ya votado (en cualquier pila) y lo que ya está en esta pila sin votar.
  const shown = await db.matchCard.findMany({
    where: { userId, OR: [{ swipedAt: { not: null } }, { filterKey: key }] },
    select: { outfit: { select: { signature: true } } },
  });
  const exclude = new Set(shown.map((c) => c.outfit.signature));
  // Variedad: cuántas veces sale ya cada prenda en lo que queda sin votar de esta pila.
  const pending = await db.matchCard.findMany({
    where: { userId, filterKey: key, swipedAt: null },
    select: { outfit: { select: { items: { select: { garmentId: true } } } } },
  });
  const used = new Map<string, number>();
  for (const c of pending)
    for (const i of c.outfit.items) used.set(i.garmentId, (used.get(i.garmentId) ?? 0) + 1);

  const candidates = generateCandidates({
    garments,
    filters,
    affinity,
    rules,
    avoidColors,
    exclude,
    now,
    seed: opts.seed ?? now.getTime() & 0x7fffffff,
    limit: CANDIDATES_FOR_AI,
  });
  if (candidates.length === 0) {
    await db.matchDeck.update({
      where: { userId_filterKey: { userId, filterKey: key } },
      data: { status: "READY", exhausted: true },
    });
    return { created: 0, source: "none" };
  }

  const inventory = new Map(garments.map((g) => [g.code, g]));
  const needShoes = garments.some((g) => g.category === "SHOES");
  const want = Math.min(MATCH_BATCH, candidates.length);
  let picks: Pick[] = [];
  let source: "ai" | "rules" = "ai";
  try {
    const ctx = await buildContext(db, userId);
    const codeOf = new Map(garments.map((g) => [g.id, g.code]));
    const result = await runStructured(deps.ai(), {
      task: "matches",
      promptVersion: MATCHES_VERSION,
      userId,
      system: MATCHES_SYSTEM,
      contextBlocks: ctx.blocks,
      instruction: matchesInstruction(
        filters,
        candidates,
        summarizeAffinity(affinity, codeOf, now),
        want,
        now,
        maxRepeat,
      ),
      schema: MatchesResultSchema,
      effort: "medium",
      maxTokens: 8000,
    });
    picks = validatePicks(result, {
      candidates,
      inventory,
      exclude,
      rules,
      needShoes,
      forgotten: !!filters.forgotten,
      now,
    }).picks;
    picks = limitRepeats(picks, maxRepeat, used).slice(0, want);
  } catch (err) {
    console.warn(`[matches] sin IA para esta tanda: ${(err as Error).message}`);
    source = "rules";
  }
  // Si la IA devolvió pocas (o nada), se completa con las mejores del código: primero
  // respetando la variedad y, si el clóset es chico, sin ella.
  if (picks.length < Math.min(3, want)) {
    const rest: Pick[] = candidates
      .filter((c) => !picks.some((p) => p.signature === c.signature))
      .map((c) => ({
        ...c,
        name: null,
        explanation: null,
        protagonist: null,
        swapNote: null,
        source: "rules" as const,
      }));
    const varied = limitRepeats([...picks, ...rest], maxRepeat, used).slice(0, want);
    picks =
      varied.length >= Math.min(3, want)
        ? varied
        : [...varied, ...rest.filter((r) => !varied.includes(r))].slice(0, Math.min(3, want));
    if (picks.every((p) => p.source === "rules")) source = "rules";
  }

  const last = await db.matchCard.aggregate({
    where: { userId, filterKey: key },
    _max: { position: true },
  });
  const position = (last._max.position ?? 0) + 1;
  const outfitIds: string[] = [];
  for (const p of picks) {
    const outfit = await ensureOutfit(db, userId, p.garments, {
      origin: "AI",
      explanation: p.explanation,
      occasion: filters.occasion ? OCCASION[filters.occasion] : null,
      weather: filters.climate?.toLowerCase() ?? null,
    });
    await db.outfit.update({
      where: { id: outfit.id },
      data: { score: p.score, ...(p.name ? { name: p.name } : {}) },
    });
    outfitIds.push(outfit.id);
  }
  // Toda la tanda aparece a la vez (la web no ve una pila a medio llenar).
  await db.$transaction([
    db.matchCard.createMany({
      data: picks.map((p, i) => ({
        userId,
        outfitId: outfitIds[i]!,
        filterKey: key,
        position: position + i,
        name: p.name,
        explanation: p.explanation,
        protagonist: p.protagonist,
        swapNote: p.swapNote,
        source: p.source,
      })),
    }),
    db.matchDeck.update({
      where: { userId_filterKey: { userId, filterKey: key } },
      data: { status: "READY", exhausted: false, error: null },
    }),
  ]);
  return { created: picks.length, source };
}

/** El trabajo se rindió: la pila queda en ERROR (la web ofrece reintentar). */
export async function giveUpDeck(db: PrismaClient, userId: string, filters: MatchFilters) {
  await db.matchDeck.updateMany({
    where: { userId, filterKey: filterKey(filters) },
    data: { status: "ERROR", error: "No se pudieron armar pintas. Intenta de nuevo." },
  });
}

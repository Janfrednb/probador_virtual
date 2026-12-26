import { z } from "zod";
import type { Occasion, PrismaClient } from "@prisma/client";
import {
  MATCH_OCCASION_LABELS,
  WEEK_NO_REPEAT_CATEGORIES,
  outfitSignature,
  type GarmentCategory,
} from "@pv/shared";
import { buildContext } from "../ai/context.ts";
import { PLAN_WEEK_SYSTEM, PLAN_WEEK_VERSION } from "../ai/prompts.ts";
import { runStructured, type AiDeps } from "../ai/service.ts";
import { ensureOutfit } from "../outfits/outfits.ts";
import { computeAffinity } from "../matches/affinity.ts";
import { generateCandidates, type Candidate, type MatchGarment } from "../matches/candidates.ts";
import { isComplete, loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { loadSwipeSamples } from "../matches/tastes.ts";

export const WEEK_PLAN_JOB = "week.plan";
export const WEEK_SWAP_JOB = "week.swap";

export const WeekResultSchema = z.object({
  dias: z.array(
    z.object({ dia: z.number().int(), prendas: z.array(z.string()), por_que: z.string() }),
  ),
  nota: z.string(),
});
export type WeekResult = z.infer<typeof WeekResultSchema>;

export interface WeekDayPick {
  dayIndex: number;
  garments: MatchGarment[];
  signature: string;
  why: string | null;
}

const VISIBLE = new Set<GarmentCategory>(WEEK_NO_REPEAT_CATEGORIES);
const visibleIds = (gs: MatchGarment[]) =>
  new Set(gs.filter((g) => VISIBLE.has(g.category)).map((g) => g.id));

/** ¿Las dos pintas comparten algo visible (arriba, vestido o capa)? */
export function sharesVisible(a: MatchGarment[], b: MatchGarment[]): boolean {
  const va = visibleIds(a);
  return [...visibleIds(b)].some((id) => va.has(id));
}

/** Choques con el día anterior y el siguiente (ya planeados o fijos). */
function neighborClash(
  dayIndex: number,
  gs: MatchGarment[],
  planned: Map<number, MatchGarment[]>,
): number | null {
  for (const d of [dayIndex - 1, dayIndex + 1]) {
    const other = planned.get(d);
    if (other && sharesVisible(gs, other)) return d;
  }
  return null;
}

/**
 * Revisa la semana que propuso la IA: códigos del clóset, pintas completas, nada visible
 * repetido en días seguidos (contra los otros días pedidos y los fijos) y sin pintas iguales.
 */
export function validateWeek(
  result: WeekResult,
  ctx: {
    targets: number[];
    inventory: Map<string, MatchGarment>;
    fixed: Map<number, MatchGarment[]>;
    banned: Set<string>;
    needShoes: boolean;
  },
): { days: WeekDayPick[]; problems: string[] } {
  const byLower = new Map([...ctx.inventory].map(([c, g]) => [c.toLowerCase(), g]));
  const problems: string[] = [];
  const days: WeekDayPick[] = [];
  const planned = new Map(ctx.fixed);
  const seen = new Set(ctx.banned);
  for (const dayIndex of [...ctx.targets].sort((a, b) => a - b)) {
    const d = result.dias.find((x) => x.dia === dayIndex);
    if (!d) {
      problems.push(`Falta el día ${dayIndex}.`);
      continue;
    }
    const codes = [...new Set(d.prendas.map((c) => c.replace(/\s+/g, "")))];
    const unknown = codes.filter((c) => !byLower.has(c.toLowerCase()));
    if (unknown.length > 0) {
      problems.push(`Día ${dayIndex}: ${unknown.join(", ")} no está en el INVENTARIO.`);
      continue;
    }
    const gs = codes.map((c) => byLower.get(c.toLowerCase())!);
    if (!isComplete(gs, ctx.needShoes)) {
      problems.push(`Día ${dayIndex}: pinta incompleta (arriba y abajo o vestido, y zapatos).`);
      continue;
    }
    const clash = neighborClash(dayIndex, gs, planned);
    if (clash !== null) {
      problems.push(`Día ${dayIndex}: repite la parte de arriba, vestido o capa del día ${clash}.`);
      continue;
    }
    const signature = outfitSignature(gs.map((g) => g.code));
    if (seen.has(signature)) {
      problems.push(`Día ${dayIndex}: ${signature} repite otra pinta de la semana.`);
      continue;
    }
    seen.add(signature);
    planned.set(dayIndex, gs);
    days.push({ dayIndex, garments: gs, signature, why: d.por_que.trim().slice(0, 200) || null });
  }
  return { days, problems };
}

/** Respaldo sin IA: el mejor candidato de cada día que no choque con sus vecinos. */
export function greedyWeek(
  targets: { dayIndex: number; occasion: Occasion }[],
  candidates: Map<Occasion, Candidate[]>,
  fixed: Map<number, MatchGarment[]>,
  banned: Set<string>,
): WeekDayPick[] {
  const planned = new Map(fixed);
  const seen = new Set(banned);
  const out: WeekDayPick[] = [];
  for (const t of [...targets].sort((a, b) => a.dayIndex - b.dayIndex)) {
    const c = (candidates.get(t.occasion) ?? []).find(
      (x) => !seen.has(x.signature) && neighborClash(t.dayIndex, x.garments, planned) === null,
    );
    if (!c) continue;
    seen.add(c.signature);
    planned.set(t.dayIndex, c.garments);
    out.push({ dayIndex: t.dayIndex, garments: c.garments, signature: c.signature, why: null });
  }
  return out;
}

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (d: Date) =>
  `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;

export function weekInstruction(input: {
  targets: { dayIndex: number; date: Date; occasion: Occasion }[];
  fixed: { dayIndex: number; codes: string[] }[];
  candidates: Map<Occasion, Candidate[]>;
  liked: string[][];
  banned: Set<string>;
  problems: string[];
}): string {
  const lines = [
    "SEMANA (días a planear)",
    ...input.targets.map(
      (t) => `${t.dayIndex} (${shortDate(t.date)}): ${MATCH_OCCASION_LABELS[t.occasion]}`,
    ),
  ];
  if (input.fixed.length > 0)
    lines.push(
      "",
      "DÍAS YA PLANEADOS (no cambian; no repitas su parte de arriba en el día de al lado)",
      ...input.fixed.map((f) => `${f.dayIndex}: ${f.codes.join(" + ")}`),
    );
  for (const [occ, cs] of input.candidates)
    lines.push(
      "",
      `CANDIDATOS PARA ${MATCH_OCCASION_LABELS[occ].toUpperCase()}`,
      ...cs.map((c, i) => `${i + 1}. ${c.garments.map((g) => g.code).join(" + ")}`),
    );
  if (input.liked.length > 0)
    lines.push("", "PINTAS QUE LE GUSTARON", ...input.liked.map((codes) => codes.join(" + ")));
  if (input.banned.size > 0)
    lines.push("", "NO REPETIR (pintas exactas que no pueden salir)", ...[...input.banned].sort());
  if (input.problems.length > 0)
    lines.push("", "Tu propuesta anterior tenía estos problemas; corrígelos:", ...input.problems);
  lines.push(
    "",
    `Devuelve en "dias" solo los días ${input.targets.map((t) => t.dayIndex).join(", ")}.`,
  );
  return lines.join("\n");
}

export interface WeekDeps {
  db: PrismaClient;
  ai: () => AiDeps;
}

/** Número de día (1 = lunes … 7 = domingo) de una fecha DATE. */
export const dayIndexOf = (date: Date) => ((date.getUTCDay() + 6) % 7) + 1;

/**
 * Arma (o rehace) la semana. Con `only`, cambia solo esos días. Si la IA no está disponible o
 * no logra una semana válida, la arma el código (mejor candidato que no choque).
 */
export async function planWeek(
  deps: WeekDeps,
  planId: string,
  only?: number[],
): Promise<{ planned: number; source: "ai" | "rules" }> {
  const { db } = deps;
  const plan = await db.weeklyPlan.findUnique({
    where: { id: planId },
    include: {
      days: {
        orderBy: { date: "asc" },
        include: {
          outfit: {
            select: {
              signature: true,
              items: { select: { garmentId: true } },
            },
          },
        },
      },
    },
  });
  if (!plan) return { planned: 0, source: "rules" };
  const userId = plan.userId;
  if (!only)
    await db.weeklyPlan.update({
      where: { id: planId },
      data: { planStatus: "PROCESSING", planError: null },
    });

  const garments = await loadMatchGarments(db, userId);
  const byId = new Map(garments.map((g) => [g.id, g]));
  const inventory = new Map(garments.map((g) => [g.code, g]));
  const needShoes = garments.some((g) => g.category === "SHOES");
  const { rules, avoidColors } = await loadStyleConstraints(db, userId);
  const affinity = computeAffinity(await loadSwipeSamples(db, userId));

  const days = plan.days.map((d) => ({ ...d, dayIndex: dayIndexOf(d.date) }));
  const targets = days
    .filter((d) => d.occasion && (!only || only.includes(d.dayIndex)))
    .map((d) => ({ dayIndex: d.dayIndex, date: d.date, occasion: d.occasion! }));
  const fixedDays = only ? days.filter((d) => !only.includes(d.dayIndex) && d.outfit) : [];
  const fixed = new Map(
    fixedDays.map((d) => [
      d.dayIndex,
      d.outfit!.items.flatMap((i) => (byId.get(i.garmentId) ? [byId.get(i.garmentId)!] : [])),
    ]),
  );
  const banned = new Set<string>(fixedDays.map((d) => d.outfit!.signature));
  // Al cambiar un día, tampoco puede volver la pinta que tenía.
  if (only)
    for (const d of days) if (only.includes(d.dayIndex) && d.outfit) banned.add(d.outfit.signature);

  const seed = Date.now() & 0x7fffffff;
  const candidates = new Map<Occasion, Candidate[]>();
  for (const occ of new Set(targets.map((t) => t.occasion)))
    candidates.set(
      occ,
      generateCandidates({
        garments,
        filters: { occasion: occ },
        affinity,
        rules,
        avoidColors,
        exclude: banned,
        seed: seed + occ.length,
        limit: Math.min(15, 5 + 2 * targets.filter((t) => t.occasion === occ).length),
      }),
    );

  const likedCards = await db.matchCard.findMany({
    where: { userId, action: "LIKE", outfit: { isFavorite: true } },
    orderBy: { swipedAt: "desc" },
    take: 12,
    select: { outfit: { select: { items: { select: { garmentId: true } } } } },
  });
  const liked = likedCards
    .map((c) => c.outfit.items.flatMap((i) => byId.get(i.garmentId)?.code ?? []))
    .filter((codes) => codes.length > 1);

  let picks: WeekDayPick[] | null = null;
  let source: "ai" | "rules" = "ai";
  let note: string | null = null;
  try {
    const ctx = await buildContext(db, userId);
    let problems: string[] = [];
    for (let attempt = 0; attempt < 2 && !picks; attempt++) {
      const result = await runStructured(deps.ai(), {
        task: "plan_week",
        promptVersion: PLAN_WEEK_VERSION,
        userId,
        system: PLAN_WEEK_SYSTEM,
        contextBlocks: ctx.blocks,
        instruction: weekInstruction({
          targets,
          fixed: fixedDays.map((d) => ({
            dayIndex: d.dayIndex,
            codes: fixed.get(d.dayIndex)!.map((g) => g.code),
          })),
          candidates,
          liked,
          banned,
          problems,
        }),
        schema: WeekResultSchema,
        effort: "medium",
        maxTokens: 6000,
      });
      const v = validateWeek(result, {
        targets: targets.map((t) => t.dayIndex),
        inventory,
        fixed,
        banned,
        needShoes,
      });
      if (v.problems.length === 0) {
        picks = v.days;
        note = result.nota.trim().slice(0, 300) || null;
      }
      problems = v.problems;
    }
    if (!picks) console.warn(`[week] la IA no logró una semana válida: ${problems.join(" ")}`);
  } catch (err) {
    console.warn(`[week] sin IA: ${(err as Error).message}`);
  }
  if (!picks) {
    source = "rules";
    picks = greedyWeek(targets, candidates, fixed, banned);
  }

  const byDay = new Map(picks.map((p) => [p.dayIndex, p]));
  for (const t of targets) {
    const p = byDay.get(t.dayIndex);
    const outfitId = p
      ? (
          await ensureOutfit(db, userId, p.garments, {
            origin: "AI",
            explanation: p.why,
            occasion: t.occasion,
          })
        ).id
      : null;
    await db.weeklyPlanDay.updateMany({
      where: { planId, date: t.date },
      data: { outfitId, why: p?.why ?? null },
    });
  }
  if (!only)
    await db.weeklyPlan.update({
      where: { id: planId },
      data: { planStatus: "READY", planNote: source === "ai" ? note : null },
    });
  return { planned: picks.length, source };
}

/** El trabajo se rindió: la semana queda en ERROR con un mensaje. */
export async function giveUpWeek(db: PrismaClient, planId: string) {
  await db.weeklyPlan.updateMany({
    where: { id: planId, planStatus: { not: "READY" } },
    data: { planStatus: "ERROR", planError: "No se pudo armar la semana. Intenta de nuevo." },
  });
}

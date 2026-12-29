import type { GarmentCategory } from "@pv/shared";
import { breaksRules, type MatchGarment, type MatchRule } from "../matches/candidates.ts";
import { combines } from "../rotation/logic.ts";

/**
 * Fase 5, en código (sin IA): cuántas pintas nuevas abre una prenda que todavía no se tiene y
 * cómo repartir la lista mes a mes sin pasarse del presupuesto. Se recalcula en cada lectura,
 * así que cambia sola al agregar, vender o regalar prendas.
 */

/** Atributos de una prenda por comprar (idea de la IA o lo que vio el filtro). */
export interface WishGarment {
  category: GarmentCategory;
  subcategory: string | null;
  color: string | null;
  formality: number | null;
  pattern: string | null;
  fabric: string | null;
}

export const virtualGarment = (w: WishGarment, id = "nueva"): MatchGarment => ({
  id: `wish:${id}`,
  code: "NUEVA",
  category: w.category,
  subcategory: w.subcategory,
  primaryColor: w.color,
  pattern: w.pattern,
  fabric: w.fabric,
  formality: w.formality,
  seasons: [],
  lastWornAt: null,
});

/** Todas las prendas combinan entre sí de a pares y no rompen reglas. */
function fits(gs: MatchGarment[], rules: MatchRule[]): boolean {
  for (let i = 0; i < gs.length; i++)
    for (let j = i + 1; j < gs.length; j++) if (!combines(gs[i]!, gs[j]!, rules)) return false;
  return !breaksRules(gs, rules);
}

/**
 * Pintas completas (arriba+abajo o vestido, con zapatos si hay zapatos en el clóset) que se
 * pueden armar. Cada base cuenta una vez si algún zapato le sirve.
 */
export function completeOutfits(garments: MatchGarment[], rules: MatchRule[]): MatchGarment[][] {
  const of = (c: GarmentCategory) => garments.filter((g) => g.category === c);
  const shoes = of("SHOES");
  const bases = [
    ...of("TOP").flatMap((t) => of("BOTTOM").map((b) => [t, b])),
    ...of("DRESS").map((d) => [d]),
  ].filter((b) => fits(b, rules));
  if (shoes.length === 0) return bases;
  return bases.flatMap((b) => {
    const z = shoes.find((s) => fits([...b, s], rules));
    return z ? [[...b, z]] : [];
  });
}

/** Con qué categorías se mira si "combina con" (para mostrar códigos). */
const PARTNERS: Record<GarmentCategory, GarmentCategory[]> = {
  TOP: ["BOTTOM", "OUTERWEAR", "SHOES"],
  BOTTOM: ["TOP", "OUTERWEAR", "SHOES"],
  DRESS: ["OUTERWEAR", "SHOES", "ACCESSORY"],
  OUTERWEAR: ["TOP", "BOTTOM", "DRESS"],
  SHOES: ["BOTTOM", "DRESS"],
  ACCESSORY: ["TOP", "BOTTOM", "DRESS", "OUTERWEAR"],
};

export interface Impact {
  /** Pintas completas que no se podían armar antes. */
  newOutfits: number;
  /** Pintas que ya existen y esta prenda complementa (capas y accesorios). */
  improves: number;
  /** Prendas del clóset con las que combina (códigos por categoría). */
  combinesWith: Partial<Record<GarmentCategory, string[]>>;
  combinesCount: number;
  /** Prendas del clóset en esas categorías (con cuántas PODRÍA combinar). */
  partnersAvailable: number;
  /** Puntaje para ordenar: pintas nuevas pesan 1; complementar, menos. */
  score: number;
}

export function impactOf(w: WishGarment, garments: MatchGarment[], rules: MatchRule[]): Impact {
  const v = virtualGarment(w);
  const combinesWith: Impact["combinesWith"] = {};
  let combinesCount = 0;
  let partnersAvailable = 0;
  for (const g of garments) {
    if (!PARTNERS[w.category].includes(g.category)) continue;
    partnersAvailable++;
    if (combines(v, g, rules)) {
      (combinesWith[g.category] ??= []).push(g.code);
      combinesCount++;
    }
  }
  const before = completeOutfits(garments, rules);
  let newOutfits = 0;
  let improves = 0;
  if (w.category === "OUTERWEAR" || w.category === "ACCESSORY") {
    improves = before.filter((o) => fits([...o, v], rules)).length;
  } else {
    newOutfits = Math.max(0, completeOutfits([...garments, v], rules).length - before.length);
    // Otros zapatos: aunque las pintas ya tengan zapatos, dan otra opción (p. ej. más formal).
    if (w.category === "SHOES")
      improves = before.filter((o) =>
        fits([...o.filter((x) => x.category !== "SHOES"), v], rules),
      ).length;
  }
  const weight = w.category === "OUTERWEAR" ? 0.4 : w.category === "SHOES" ? 0.3 : 0.2;
  return {
    newOutfits,
    improves,
    combinesWith,
    combinesCount,
    partnersAvailable,
    score: Math.round((newOutfits + improves * weight) * 10) / 10,
  };
}

export interface PlanInput {
  id: string;
  score: number;
  priceMinCop: number | null;
  priceMaxCop: number | null;
}

export interface MonthPlan {
  /** Primer día del mes, "2027-01-01". */
  month: string;
  itemIds: string[];
  /** Lo que se reserva (precio máximo de cada idea, para no pasarse nunca). */
  totalCop: number;
  /** Lo que queda para ese mes (incluye lo ya gastado en el mes actual). */
  availableCop: number;
  /** Tope de precio para ideas cuyo rango se pasa del presupuesto (id → tope en COP). */
  caps: Record<string, number>;
}

/** Precio que se reserva: el máximo del rango (o el mínimo si es lo único que hay). */
export const reserveOf = (i: Pick<PlanInput, "priceMinCop" | "priceMaxCop">) =>
  i.priceMaxCop ?? i.priceMinCop ?? null;

const monthKey = (y: number, m: number) => {
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
};

/**
 * Reparte por impacto: cada idea va al primer mes (desde el actual) donde cabe su precio
 * máximo. Nunca se pasa del presupuesto mensual; lo que cuesta más que un mes entero queda
 * aparte. Sin precio o sin impacto también queda aparte.
 */
export function planMonths(
  items: PlanInput[],
  opts: {
    budgetCop: number;
    spentThisMonthCop: number;
    year: number;
    month: number;
    months?: number;
  },
): {
  months: MonthPlan[];
  unplanned: { id: string; reason: "over_budget" | "no_price" | "no_impact" | "later" }[];
} {
  const horizon = opts.months ?? 6;
  const months: MonthPlan[] = Array.from({ length: horizon }, (_, i) => ({
    month: monthKey(opts.year, opts.month + i),
    itemIds: [],
    totalCop: 0,
    availableCop: Math.max(0, opts.budgetCop - (i === 0 ? opts.spentThisMonthCop : 0)),
    caps: {},
  }));
  const unplanned: { id: string; reason: "over_budget" | "no_price" | "no_impact" | "later" }[] =
    [];
  const sorted = [...items].sort(
    (a, b) => b.score - a.score || (reserveOf(a) ?? Infinity) - (reserveOf(b) ?? Infinity),
  );
  for (const it of sorted) {
    let cost = reserveOf(it);
    if (cost == null) {
      unplanned.push({ id: it.id, reason: "no_price" });
      continue;
    }
    if (it.score <= 0) {
      unplanned.push({ id: it.id, reason: "no_impact" });
      continue;
    }
    // El rango empieza dentro del presupuesto pero termina fuera: se planea con tope (el mes
    // entero) y se busca a ese precio. Así nunca se pasa.
    let capped = false;
    if (cost > opts.budgetCop) {
      const min = it.priceMinCop ?? cost;
      if (min > opts.budgetCop) {
        unplanned.push({ id: it.id, reason: "over_budget" });
        continue;
      }
      cost = opts.budgetCop;
      capped = true;
    }
    const need = cost;
    const slot = months.find((m) => m.availableCop - m.totalCop >= need);
    if (!slot) {
      unplanned.push({ id: it.id, reason: "later" });
      continue;
    }
    slot.itemIds.push(it.id);
    slot.totalCop += cost;
    if (capped) slot.caps[it.id] = cost;
  }
  return { months, unplanned };
}

/** Año y mes (0-11) en Colombia. */
export function colombiaYearMonth(now = new Date()): { year: number; month: number } {
  const local = new Date(now.getTime() - 5 * 3_600_000);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() };
}

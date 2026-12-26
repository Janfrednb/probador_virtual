import type { GarmentCategory } from "@pv/shared";
import { breaksRules, harmony, type MatchGarment, type MatchRule } from "../matches/candidates.ts";

/**
 * Uso y rotación (Fase 4): reglas puras (sin base de datos) para alertas de prendas sin usar
 * y estadísticas del clóset.
 */

export const ROTATE_DAYS = 30;
export const DECIDE_DAYS = 90;
/** "Ya la probé": no volver a avisar de esa prenda en este tiempo. */
export const TRY_GRACE_DAYS = 21;
export const SNOOZE_DAYS = 30;

const DAY = 86_400_000;

export type AlertKind = "ROTATE_30D" | "DECIDE_90D";

/** Días sin usarla: desde el último uso o, si nunca se usó, desde que entró al clóset. */
export function idleDays(
  g: { lastWornAt: Date | null; statusChangedAt: Date | null; createdAt: Date },
  now: Date,
): number {
  const since = g.lastWornAt ?? g.statusChangedAt ?? g.createdAt;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY));
}

export function alertKindFor(days: number): AlertKind | null {
  return days >= DECIDE_DAYS ? "DECIDE_90D" : days >= ROTATE_DAYS ? "ROTATE_30D" : null;
}

export interface ExistingAlert {
  id: string;
  garmentId: string;
  type: AlertKind;
  status: "OPEN" | "SNOOZED" | "RESOLVED";
  snoozedTo: Date | null;
}

/**
 * Qué alertas crear y cuáles cerrar:
 * - crea la que toca (30 o 90 días) si no hay una abierta ni una pausa vigente de ese tipo;
 * - al pasar a 90 días se cierra la de 30 (escalada);
 * - si la prenda se volvió a usar, se cierran sus alertas abiertas o pausadas ("usada").
 */
export function planAlerts(
  garments: { id: string; idle: number }[],
  existing: ExistingAlert[],
  now: Date,
): { create: { garmentId: string; type: AlertKind }[]; resolve: { id: string; why: string }[] } {
  const create: { garmentId: string; type: AlertKind }[] = [];
  const resolve: { id: string; why: string }[] = [];
  const byGarment = new Map<string, ExistingAlert[]>();
  for (const a of existing) byGarment.set(a.garmentId, [...(byGarment.get(a.garmentId) ?? []), a]);
  for (const g of garments) {
    const mine = byGarment.get(g.id) ?? [];
    const live = mine.filter((a) => a.status === "OPEN" || a.status === "SNOOZED");
    const kind = alertKindFor(g.idle);
    if (!kind) {
      for (const a of live) resolve.push({ id: a.id, why: "usada" });
      continue;
    }
    const blocked = (t: AlertKind) =>
      mine.some(
        (a) =>
          a.type === t &&
          (a.status === "OPEN" || (a.snoozedTo !== null && a.snoozedTo.getTime() > now.getTime())),
      );
    if (kind === "DECIDE_90D")
      for (const a of live)
        if (a.type === "ROTATE_30D" && a.status === "OPEN")
          resolve.push({ id: a.id, why: "escalada" });
    // Una pausa vigente de 90 días también calla la de 30 (y al revés no hace falta).
    if (!blocked(kind) && !(kind === "ROTATE_30D" && blocked("DECIDE_90D")))
      create.push({ garmentId: g.id, type: kind });
  }
  return { create, resolve };
}

/** Categorías con las que una prenda forma pinta (para "huérfanas"). */
const PARTNERS: Partial<Record<GarmentCategory, GarmentCategory[]>> = {
  TOP: ["BOTTOM"],
  BOTTOM: ["TOP"],
  DRESS: ["SHOES"],
  OUTERWEAR: ["TOP", "DRESS"],
  SHOES: ["BOTTOM", "DRESS"],
};

/** Dos prendas combinan si no rompen reglas, no chocan en color/estampado ni en formalidad. */
export function combines(a: MatchGarment, b: MatchGarment, rules: MatchRule[]): boolean {
  if (breaksRules([a, b], rules)) return false;
  if (harmony([a, b]) < -1) return false;
  if (a.formality != null && b.formality != null && Math.abs(a.formality - b.formality) > 2)
    return false;
  return true;
}

/** Con cuántas prendas combina cada una (solo categorías que forman pinta). */
export function partnerCounts(garments: MatchGarment[], rules: MatchRule[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of garments) {
    const cats = PARTNERS[g.category];
    if (!cats) continue;
    out.set(
      g.id,
      garments.filter((o) => o.id !== g.id && cats.includes(o.category) && combines(g, o, rules))
        .length,
    );
  }
  return out;
}

/** Huérfanas: combinan con menos de 3 prendas. */
export const ORPHAN_BELOW = 3;

/** Costo por uso en COP (precio / usos; sin usos = el precio completo). */
export function costPerUse(priceCop: number | null, wearCount: number): number | null {
  if (priceCop == null || priceCop <= 0) return null;
  return Math.round(priceCop / Math.max(1, wearCount));
}

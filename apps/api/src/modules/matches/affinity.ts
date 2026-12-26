/**
 * Aprendizaje de gustos (Fase 3, doc 07 §7.6): afinidades por prenda, color y par de prendas a
 * partir de los swipes, sin entrenar modelos. Like = +1, dislike = −1, con decaimiento en el
 * tiempo. Un dislike pesa sobre todo en los pares (la combinación), poco en cada prenda sola.
 * Determinista y sin base de datos para poder probarlo.
 */

export interface SwipeSample {
  like: boolean;
  at: Date;
  garments: { id: string; code: string; color: string | null }[];
}

export interface Affinity {
  garment: Map<string, number>;
  color: Map<string, number>;
  pair: Map<string, number>;
  likes: number;
  dislikes: number;
}

/** Vida media del peso de un swipe: lo de hace 45 días cuenta la mitad. */
export const HALF_LIFE_DAYS = 45;

const W = {
  like: { garment: 1, color: 0.6, pair: 1 },
  dislike: { garment: 0.3, color: 0.4, pair: 1 },
};

export const pairKey = (a: string, b: string) => (a < b ? `${a}+${b}` : `${b}+${a}`);

export function colorFamily(color: string | null | undefined): string | null {
  const c = color?.trim().toLowerCase();
  return c ? c.split(/\s+/)[0]! : null;
}

function bump(m: Map<string, number>, k: string, v: number) {
  m.set(k, (m.get(k) ?? 0) + v);
}

export function computeAffinity(samples: SwipeSample[], now = new Date()): Affinity {
  const a: Affinity = {
    garment: new Map(),
    color: new Map(),
    pair: new Map(),
    likes: 0,
    dislikes: 0,
  };
  for (const s of samples) {
    const ageDays = Math.max(0, (now.getTime() - s.at.getTime()) / 86_400_000);
    const decay = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
    const w = s.like ? W.like : W.dislike;
    const sign = s.like ? 1 : -1;
    if (s.like) a.likes++;
    else a.dislikes++;
    const ids = [...new Set(s.garments.map((g) => g.id))];
    for (const id of ids) bump(a.garment, id, sign * w.garment * decay);
    const colors = new Set(s.garments.flatMap((g) => colorFamily(g.color) ?? []));
    for (const c of colors) bump(a.color, c, sign * w.color * decay);
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        bump(a.pair, pairKey(ids[i]!, ids[j]!), sign * w.pair * decay);
  }
  return a;
}

/** Puntaje de afinidad de una pinta: pares + prendas + colores (acotado para no dominar). */
export function affinityScore(
  a: Affinity,
  garments: { id: string; color: string | null }[],
): number {
  let s = 0;
  const ids = garments.map((g) => g.id);
  for (const id of ids) s += 0.5 * (a.garment.get(id) ?? 0);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) s += a.pair.get(pairKey(ids[i]!, ids[j]!)) ?? 0;
  const colors = new Set(garments.flatMap((g) => colorFamily(g.color) ?? []));
  for (const c of colors) s += 0.5 * (a.color.get(c) ?? 0);
  return Math.max(-6, Math.min(6, s));
}

export interface SwipeTastes {
  likes: number;
  dislikes: number;
  /** Frases cortas para el PERFIL que ve la IA. */
  gusta: string[];
  noGusta: string[];
  actualizado: string;
}

/** Resumen legible (va a StyleProfile.learnedTastes.swipes y al prompt de matches). */
export function summarizeAffinity(
  a: Affinity,
  codeOf: Map<string, string>,
  now = new Date(),
): SwipeTastes {
  const top = (m: Map<string, number>, sign: 1 | -1, n: number, min = 0.6) =>
    [...m]
      .filter(([, v]) => v * sign >= min)
      .sort((x, y) => (y[1] - x[1]) * sign)
      .slice(0, n);
  const pairText = (k: string) =>
    k
      .split("+")
      .map((id) => codeOf.get(id))
      .every(Boolean)
      ? k
          .split("+")
          .map((id) => codeOf.get(id))
          .join(" con ")
      : null;
  const gusta = [
    ...top(a.pair, 1, 4).flatMap(([k]) => pairText(k) ?? []),
    ...top(a.garment, 1, 4).flatMap(([id]) => (codeOf.get(id) ? [`la ${codeOf.get(id)}`] : [])),
    ...top(a.color, 1, 3).map(([c]) => `el ${c}`),
  ];
  const noGusta = [
    ...top(a.pair, -1, 4).flatMap(([k]) => pairText(k) ?? []),
    ...top(a.color, -1, 3).map(([c]) => `el ${c}`),
  ];
  return {
    likes: a.likes,
    dislikes: a.dislikes,
    gusta,
    noGusta,
    actualizado: now.toISOString(),
  };
}

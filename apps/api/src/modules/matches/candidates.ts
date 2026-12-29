import {
  FORGOTTEN_DAYS,
  outfitSignature,
  type GarmentCategory,
  type MatchFilters,
  type Occasion,
} from "@pv/shared";
import { affinityScore, colorFamily, type Affinity } from "./affinity.ts";

/**
 * Generador de candidatos (Fase 3, doc 04 §4.5 paso 1): combina prendas ACTIVE por categoría,
 * poda con reglas y filtros (ocasión, clima, "no uso hace rato"), quita firmas ya vistas y
 * puntúa con lo aprendido de los swipes. La IA después elige y explica entre los mejores.
 * Determinista (con semilla) y sin base de datos para poder probarlo.
 */

export interface MatchGarment {
  id: string;
  code: string;
  category: GarmentCategory;
  subcategory: string | null;
  primaryColor: string | null;
  pattern: string | null;
  fabric: string | null;
  formality: number | null;
  seasons: string[];
  lastWornAt: Date | null;
}

export interface MatchRule {
  tipo: string;
  params: { clave: string; valor: string }[];
  activa?: boolean;
}

export interface Candidate {
  garments: MatchGarment[];
  signature: string;
  score: number;
}

/** Formalidad aceptable por ocasión (1 muy casual a 5 formal). */
export const OCCASION_FORMALITY: Record<Occasion, [number, number]> = {
  DEPORTE: [1, 2],
  CASUAL: [1, 3],
  ESTUDIO: [1, 3],
  SALIDA: [2, 4],
  CLIENTES: [3, 5],
  EVENTO: [4, 5],
};

const NEUTRALS = new Set([
  "negro",
  "blanco",
  "gris",
  "beige",
  "camel",
  "arena",
  "hueso",
  "crudo",
  "marfil",
  "azul",
  "denim",
  "café",
  "cafe",
  "marrón",
  "marron",
  "caqui",
  "kaki",
  "taupe",
  "tostado",
  "carbón",
  "plateado",
]);

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

const has = (text: string | null | undefined, word: string) =>
  !!text && !!word && plain(text).includes(plain(word));

/** Nunca usada o sin usar hace FORGOTTEN_DAYS días. */
export function isForgotten(g: Pick<MatchGarment, "lastWornAt">, now: Date): boolean {
  return !g.lastWornAt || now.getTime() - g.lastWornAt.getTime() > FORGOTTEN_DAYS * 86_400_000;
}

function fitsOccasion(g: MatchGarment, occasion: Occasion | undefined): boolean {
  if (!occasion || g.formality == null) return true;
  const [lo, hi] = OCCASION_FORMALITY[occasion];
  // Zapatos y capas tienen un punto de holgura: unos tenis blancos sirven en "salida".
  const slack = g.category === "SHOES" || g.category === "OUTERWEAR" ? 1 : 0;
  return g.formality >= lo - slack && g.formality <= hi + slack;
}

const HOT = ["calor", "verano", "calido"];
const COLD = ["frio", "invierno", "otono"];

/** Prendas de una sola temporada que no sirven con este clima (sin temporada = sirve). */
function fitsClimate(g: MatchGarment, climate: MatchFilters["climate"]): boolean {
  if (!climate || g.seasons.length === 0) return true;
  const s = g.seasons.map(plain);
  const onlyHot = s.every((x) => HOT.some((h) => x.includes(h)));
  const onlyCold = s.every((x) => COLD.some((c) => x.includes(c)));
  if (climate === "CALOR") return !onlyCold && g.category !== "OUTERWEAR";
  if (climate === "FRIO") return !onlyHot;
  return true;
}

/** Reglas del perfil que se pueden revisar en código; el resto las aplica la IA. */
export function breaksRules(garments: MatchGarment[], rules: MatchRule[]): boolean {
  for (const r of rules) {
    if (r.activa === false) continue;
    if (r.tipo === "no_combinar_prendas") {
      // Pedido en el chat: estas dos prendas nunca juntas (por id).
      const a = r.params.find((p) => p.clave === "a")?.valor;
      const b = r.params.find((p) => p.clave === "b")?.valor;
      if (a && b && garments.some((g) => g.id === a) && garments.some((g) => g.id === b))
        return true;
      continue;
    }
    const value = r.params.find((p) => p.valor)?.valor ?? "";
    if (!value) continue;
    if (r.tipo === "max_un_tono_de_familia") {
      const tones = new Set(
        garments.flatMap((g) => (has(g.primaryColor, value) ? [plain(g.primaryColor!)] : [])),
      );
      if (tones.size > 1) return true;
    } else if (r.tipo === "evitar_color_cerca_cara") {
      if (
        garments.some(
          (g) =>
            (g.category === "TOP" || g.category === "DRESS" || g.category === "OUTERWEAR") &&
            has(g.primaryColor, value),
        )
      )
        return true;
    } else if (r.tipo === "no_combinar_materiales") {
      const [a, b] = value.split(/\s*\+\s*|\s+con\s+|\s+y\s+/).map((x) => x.trim());
      if (!a || !b) continue;
      const mat = (g: MatchGarment, m: string) => has(g.fabric, m) || has(g.subcategory, m);
      const withA = garments.filter((g) => mat(g, a));
      const withB = garments.filter((g) => mat(g, b));
      if (plain(a) === plain(b) ? withA.length > 1 : withA.some((x) => withB.some((y) => y !== x)))
        return true;
    }
  }
  return false;
}

/** Armonía básica: pocos colores fuertes, un solo estampado, formalidad pareja. */
export function harmony(garments: MatchGarment[], avoidColors: string[] = []): number {
  let s = 0;
  const strong = new Set(
    garments
      .filter((g) => g.category !== "SHOES")
      .flatMap((g) => {
        const f = colorFamily(g.primaryColor);
        return f && !NEUTRALS.has(plain(f)) ? [plain(f)] : [];
      }),
  );
  if (strong.size > 2) s -= 1.5 * (strong.size - 2);
  const prints = garments.filter((g) => g.pattern && g.pattern !== "liso").length;
  if (prints > 1) s -= 1.5 * (prints - 1);
  const f = garments.flatMap((g) => (g.formality == null ? [] : [g.formality]));
  if (f.length > 1 && Math.max(...f) - Math.min(...f) > 2) s -= 1;
  for (const g of garments)
    if (
      (g.category === "TOP" || g.category === "DRESS" || g.category === "OUTERWEAR") &&
      avoidColors.some((c) => has(g.primaryColor, c))
    )
      s -= 1;
  return s;
}

/** Generador de números pseudoaleatorios con semilla (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GenerateInput {
  garments: MatchGarment[];
  filters: MatchFilters;
  affinity?: Affinity;
  rules?: MatchRule[];
  avoidColors?: string[];
  /** Firmas que no deben salir (ya votadas o ya en la pila). */
  exclude?: Set<string>;
  now?: Date;
  seed?: number;
  limit?: number;
}

/** ¿Alcanza el clóset para armar pintas distintas? Mensaje para la persona si no. */
export function closetGap(garments: MatchGarment[]): string | null {
  const n = (c: GarmentCategory) => garments.filter((g) => g.category === c).length;
  const bases = n("TOP") * n("BOTTOM") + n("DRESS");
  if (bases >= 3) return null;
  return "Necesito más prendas activas para armar pintas distintas: por ejemplo 3 partes de arriba y 2 de abajo (o algunos vestidos), y unos zapatos.";
}

export function generateCandidates(input: GenerateInput): Candidate[] {
  const now = input.now ?? new Date();
  const { filters } = input;
  const exclude = input.exclude ?? new Set<string>();
  const rules = input.rules ?? [];
  const random = rng(input.seed ?? 1);
  const limit = input.limit ?? 30;

  const ok = input.garments.filter(
    (g) => fitsOccasion(g, filters.occasion) && fitsClimate(g, filters.climate),
  );
  const of = (c: GarmentCategory) => ok.filter((g) => g.category === c);
  const tops = of("TOP");
  const bottoms = of("BOTTOM");
  const dresses = of("DRESS");
  const shoes = of("SHOES");
  const outer = filters.climate === "CALOR" ? [] : of("OUTERWEAR");
  const hasShoesAtAll = input.garments.some((g) => g.category === "SHOES");

  const bases: MatchGarment[][] = [
    ...tops.flatMap((t) => bottoms.map((b) => [t, b])),
    ...dresses.map((d) => [d]),
  ];

  const recentPenalty = (g: MatchGarment) =>
    g.lastWornAt && now.getTime() - g.lastWornAt.getTime() < 3 * 86_400_000 ? 1 : 0;

  const score = (gs: MatchGarment[]) => {
    let s = harmony(gs, input.avoidColors);
    if (input.affinity)
      s += affinityScore(
        input.affinity,
        gs.map((g) => ({ id: g.id, color: g.primaryColor })),
      );
    for (const g of gs) {
      s -= recentPenalty(g);
      if (isForgotten(g, now)) s += 0.3;
      if (filters.rain && g.seasons.some((x) => plain(x).includes("lluvia"))) s += 0.3;
    }
    const hasOuter = gs.some((g) => g.category === "OUTERWEAR");
    if (hasOuter && (filters.climate === "FRIO" || filters.rain)) s += 1.5;
    if (!hasOuter && filters.climate === "FRIO" && outer.length > 0) s -= 1;
    if (filters.rain && gs.some((g) => g.category === "SHOES" && has(g.subcategory, "sandalia")))
      s -= 2;
    return s;
  };

  const all: Candidate[] = [];
  for (const base of bases) {
    if (breaksRules(base, rules)) continue;
    // Los 2 mejores zapatos para esta base (si hay zapatos que sirvan).
    const shoeOptions: (MatchGarment | null)[] =
      shoes.length > 0
        ? shoes
            .filter((z) => !breaksRules([...base, z], rules))
            .map((z) => ({ z, s: score([...base, z]) + random() * 0.5 }))
            .sort((a, b) => b.s - a.s)
            .slice(0, 2)
            .map((x) => x.z)
        : hasShoesAtAll
          ? [] // hay zapatos, pero ninguno sirve con estos filtros: sin pintas incompletas
          : [null];
    for (const z of shoeOptions) {
      const core = z ? [...base, z] : base;
      const bestOuter = outer
        .filter((o) => !breaksRules([...core, o], rules))
        .map((o) => ({ o, s: score([...core, o]) }))
        .sort((a, b) => b.s - a.s)[0]?.o;
      const variants = bestOuter ? [core, [...core, bestOuter]] : [core];
      for (const gs of variants) {
        if (filters.forgotten && !gs.some((g) => isForgotten(g, now))) continue;
        const signature = outfitSignature(gs.map((g) => g.code));
        if (exclude.has(signature)) continue;
        all.push({ garments: gs, signature, score: score(gs) + random() * 0.8 });
      }
    }
  }

  // Variedad: una base (arriba+abajo o vestido) una sola vez; cada prenda en pocas pintas.
  all.sort((a, b) => b.score - a.score);
  const picked: Candidate[] = [];
  const baseSeen = new Set<string>();
  const uses = new Map<string, number>();
  const maxUses = (g: MatchGarment) => (g.category === "SHOES" ? 8 : 4);
  for (const c of all) {
    if (picked.length >= limit) break;
    const baseKey = c.garments
      .filter((g) => g.category === "TOP" || g.category === "BOTTOM" || g.category === "DRESS")
      .map((g) => g.id)
      .sort()
      .join("+");
    if (baseSeen.has(baseKey)) continue;
    if (c.garments.some((g) => (uses.get(g.id) ?? 0) >= maxUses(g))) continue;
    baseSeen.add(baseKey);
    for (const g of c.garments) uses.set(g.id, (uses.get(g.id) ?? 0) + 1);
    picked.push(c);
  }
  // Si la variedad dejó pocas, completa con las mejores restantes.
  for (const c of all) {
    if (picked.length >= limit) break;
    if (!picked.includes(c) && !picked.some((p) => p.signature === c.signature)) picked.push(c);
  }
  return picked;
}

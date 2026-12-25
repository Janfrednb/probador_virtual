import type { GarmentCategory } from "./enums.ts";

// C = camisetas/camisas, P = pantalones, V = vestidos y enterizos, Ch = chaquetas, Z = zapatos, A = accesorios
export const CATEGORY_PREFIX: Record<GarmentCategory, string> = {
  TOP: "C",
  BOTTOM: "P",
  DRESS: "V",
  OUTERWEAR: "Ch",
  SHOES: "Z",
  ACCESSORY: "A",
};

const PREFIX_CATEGORY: Record<string, GarmentCategory> = Object.fromEntries(
  Object.entries(CATEGORY_PREFIX).map(([cat, prefix]) => [prefix.toUpperCase(), cat]),
) as Record<string, GarmentCategory>;

export function formatCode(category: GarmentCategory, n: number): string {
  return `${CATEGORY_PREFIX[category]}${n}`;
}

/**
 * Interpreta un código como "C14", "ch3" o "Z 4".
 * "CH" se evalúa antes que "C" para no confundir Ch3 con C + "h3".
 */
export function parseCode(
  raw: string,
): { category: GarmentCategory; prefix: string; n: number } | null {
  const m = /^\s*(ch|[cpvza])\s*(\d{1,4})\s*$/i.exec(raw);
  if (!m) return null;
  const category = PREFIX_CATEGORY[m[1]!.toUpperCase()];
  const n = Number(m[2]);
  if (!category || n < 1) return null;
  return { category, prefix: CATEGORY_PREFIX[category], n };
}

/** Normaliza a la forma canónica ("ch3" → "Ch3"); null si no es un código válido. */
export function normalizeCode(raw: string): string | null {
  const parsed = parseCode(raw);
  return parsed ? `${parsed.prefix}${parsed.n}` : null;
}

/** Interpreta una fórmula de outfit como "C14 + P4 + Z4 + A5". Devuelve códigos canónicos o los inválidos. */
export function parseOutfitFormula(formula: string): { codes: string[]; invalid: string[] } {
  const parts = formula
    .split(/[+,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const codes: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    const c = normalizeCode(p);
    if (c) codes.push(c);
    else invalid.push(p);
  }
  return { codes, invalid };
}

/** Firma estable de un outfit: códigos ordenados, para deduplicar. */
export function outfitSignature(codes: string[]): string {
  return [...new Set(codes)].sort().join("+");
}

/**
 * Busca por código: "c14", "C 14" o solo "14". Coincidencia exacta primero, luego
 * los que empiezan igual (C1 → C1, C10, C11…). Con solo número, coincide en cualquier categoría.
 */
export function searchByCode<T extends { code: string | null }>(
  items: readonly T[],
  raw: string,
): T[] {
  const q = raw.replace(/\s+/g, "").toLowerCase();
  if (!q) return [];
  const exact = normalizeCode(q);
  const onlyNumber = /^\d+$/.test(q);
  return items
    .filter((g) => {
      const c = g.code?.toLowerCase() ?? "";
      return c.startsWith(q) || (onlyNumber && c.replace(/^[a-z]+/, "") === q);
    })
    .sort(
      (a, b) =>
        Number(b.code === exact) - Number(a.code === exact) ||
        (a.code ?? "").length - (b.code ?? "").length ||
        (a.code ?? "").localeCompare(b.code ?? ""),
    );
}

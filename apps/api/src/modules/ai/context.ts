import type Anthropic from "@anthropic-ai/sdk";
import type { Garment, PrismaClient, StyleProfile, User } from "@prisma/client";
import { GARMENT_CATEGORIES, parseCode } from "@pv/shared";
import { prefsText, readPrefs } from "../chat/prefs.ts";

/**
 * ContextBuilder (2.2): arma los bloques PERFIL e INVENTARIO que van antes de la petición.
 * Todo es determinista (mismo dato → mismo texto, byte a byte): orden fijo, claves ordenadas,
 * fechas solo como día y nada que dependa de la hora de la petición. Así el prefijo
 * system + PERFIL + INVENTARIO se cachea y las llamadas seguidas cuestan mucho menos.
 */

const CACHE = { type: "ephemeral" } as const;

export type ProfileInput = Pick<
  User,
  | "heightCm"
  | "sizes"
  | "monthlyBudgetCop"
  | "city"
  | "country"
  | "climate"
  | "weeklyOccasions"
  | "stylesLiked"
  | "stylesDisliked"
  | "references"
  | "preferredStores"
  | "declaredRules"
> & {
  /** Preferencias fijadas en el chat (notas, pares prohibidos, variedad). */
  aiPrefs?: unknown;
  styleProfile: Pick<
    StyleProfile,
    | "targetStyle"
    | "priorities"
    | "proportions"
    | "colorimetry"
    | "faceShape"
    | "rules"
    | "learnedTastes"
    | "summary"
  > | null;
};

export type InventoryInput = {
  id?: string;
  name?: string | null;
  designDetails?: string | null;
  /** Categoría propia ("Buzos tejidos"). */
  customCategory?: { name: string } | null;
} & Pick<
  Garment,
  | "code"
  | "status"
  | "subcategory"
  | "primaryColor"
  | "secondaryColors"
  | "pattern"
  | "fit"
  | "fabric"
  | "formality"
  | "seasons"
  | "wearCount"
  | "lastWornAt"
>;

const CLIMATE_TEXT: Record<User["climate"], string> = {
  TEMPLADO_LLUVIOSO: "templado lluvioso",
  CALIDO: "cálido",
  FRIO: "frío",
  CALIDO_HUMEDO: "cálido húmedo",
};

export function profileText(p: ProfileInput, codeOf = new Map<string, string>()): string {
  const lines = ["PERFIL"];
  const add = (label: string, value: string | null | undefined) => {
    if (value) lines.push(`${label}: ${value}`);
  };
  add("Estatura", p.heightCm ? `${p.heightCm} cm` : null);
  add("Tallas", pairs(p.sizes));
  add("Ciudad", `${p.city} (${p.country}), clima ${CLIMATE_TEXT[p.climate]}`);
  add("Presupuesto mensual", `${thousands(p.monthlyBudgetCop)} COP`);
  add("Ocasiones por semana", pairs(p.weeklyOccasions));
  add("Le gusta", list(p.stylesLiked));
  add("No le gusta", list(p.stylesDisliked));
  add("Referencias", list(p.references));
  add("Tiendas", list(p.preferredStores));
  add("Reglas que ya usa", list(p.declaredRules));

  const s = p.styleProfile;
  if (s) {
    add("Estilo objetivo", clean(s.targetStyle));
    add("Prioridades", list(s.priorities));
    add("Proporciones", stableJson(s.proportions));
    add("Colorimetría", stableJson(s.colorimetry));
    add("Forma de cara", clean(s.faceShape));
    const rules = activeRules(s.rules);
    if (rules.length > 0) lines.push("Reglas de estilo:", ...rules.map((r) => `- ${r}`));
    add("Gustos aprendidos", stableJson(s.learnedTastes));
    add("Resumen", clean(s.summary));
  }
  if (p.aiPrefs) lines.push(...prefsText(readPrefs(p.aiPrefs), codeOf));
  return lines.join("\n");
}

const INVENTORY_HEADER = [
  "INVENTARIO (solo prendas activas; cita únicamente estos códigos)",
  "Prefijos: C camisetas y camisas, P pantalones y faldas, V vestidos y enterizos, Ch chaquetas, Z zapatos, A accesorios.",
  "código | tipo | color | estampado | fit | tela | formalidad 1-5 | temporada | veces usada | último uso | detalles",
];

export function inventoryText(garments: InventoryInput[]): string {
  const rows = garments
    .filter((g): g is InventoryInput & { code: string } => g.status === "ACTIVE" && !!g.code)
    .sort((a, b) => codeKey(a.code) - codeKey(b.code));
  if (rows.length === 0) return [...INVENTORY_HEADER.slice(0, 1), "(vacío)"].join("\n");
  return [...INVENTORY_HEADER, ...rows.map(inventoryLine)].join("\n");
}

function inventoryLine(g: InventoryInput & { code: string }): string {
  const color = g.primaryColor
    ? [g.primaryColor, ...[...g.secondaryColors].sort()].map(clean).join(" + ")
    : null;
  return [
    g.code,
    // El nombre que puso la persona va con el tipo: "camisa oxford «la de la boda»".
    // y su categoría propia entre corchetes: "buzo de punto [Buzos tejidos]".
    [
      clean(g.subcategory),
      g.name ? `«${clean(g.name)}»` : null,
      g.customCategory ? `[${clean(g.customCategory.name)}]` : null,
    ]
      .filter(Boolean)
      .join(" ") || null,
    color,
    clean(g.pattern),
    g.fit?.toLowerCase(),
    clean(g.fabric),
    g.formality?.toString(),
    list(g.seasons),
    g.wearCount.toString(),
    g.lastWornAt ? g.lastWornAt.toISOString().slice(0, 10) : "nunca",
    clean(g.designDetails),
  ]
    .map((v) => v || "-")
    .join(" | ");
}

/** Bloques listos para runStructured, cada uno con su punto de caché. */
export function contextBlocks(
  profile: ProfileInput,
  garments: InventoryInput[],
): Anthropic.Beta.BetaTextBlockParam[] {
  const codeOf = new Map(
    garments.flatMap((g) => (g.id && g.code && g.status === "ACTIVE" ? [[g.id, g.code]] : [])),
  );
  return [
    { type: "text", text: profileText(profile, codeOf), cache_control: CACHE },
    { type: "text", text: inventoryText(garments), cache_control: CACHE },
  ];
}

/**
 * Lee el perfil y el inventario del usuario y arma los bloques.
 * `codes` sirve para validar después que la IA no invente códigos.
 */
export async function buildContext(db: PrismaClient, userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: { styleProfile: true },
  });
  const garments = await db.garment.findMany({
    where: { userId, status: "ACTIVE" },
    include: { customCategory: { select: { name: true } } },
  });
  const codes = new Set(garments.flatMap((g) => (g.code ? [g.code] : [])));
  return { blocks: contextBlocks(user, garments), codes };
}

// ───────────────────────── utilidades deterministas ─────────────────────────

/** Orden por categoría (C, P, V, Ch, Z, A) y luego por número: C2 antes que C10. */
function codeKey(code: string): number {
  const p = parseCode(code);
  if (!p) return Number.MAX_SAFE_INTEGER;
  return GARMENT_CATEGORIES.indexOf(p.category) * 1_000_000 + p.n;
}

/** Texto de usuario en una sola línea y sin el separador de columnas. */
function clean(v: string | null | undefined): string | null {
  const t = v?.replace(/[\s|]+/g, " ").trim();
  return t || null;
}

function list(values: string[] | null | undefined): string | null {
  const items = (values ?? []).map(clean).filter((v): v is string => !!v);
  return items.length > 0 ? items.join(", ") : null;
}

/** { top: "M", bottom: "32" } → "bottom 32 · top M" (claves ordenadas). */
function pairs(json: unknown): string | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const entries = Object.entries(json as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${clean(k)} ${clean(String(v))}`);
  return entries.length > 0 ? entries.join(" · ") : null;
}

/** JSON con claves ordenadas en todos los niveles (el orden de Postgres no está garantizado). */
export function stableJson(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const sortKeys = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sortKeys)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.keys(x as object)
              .sort()
              .map((k) => [k, sortKeys((x as Record<string, unknown>)[k])]),
          )
        : x;
  return JSON.stringify(sortKeys(v));
}

/** Reglas activas del perfil (StyleRule[]), en el orden guardado. */
function activeRules(rules: unknown): string[] {
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const { texto, activa } = r as { texto?: unknown; activa?: unknown };
    const t = typeof texto === "string" ? clean(texto) : null;
    return t && activa !== false ? [t] : [];
  });
}

/** 100000 → "100.000" sin depender del locale del servidor. */
function thousands(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

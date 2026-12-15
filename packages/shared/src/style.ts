import { z } from "zod";

/**
 * Perfil de estilo editable (1.9). Misma forma que produce la IA en la Fase 2
 * (ai/schemas.ts: colorimetria.paleta/evitar, estilo_objetivo, prioridades, reglas),
 * para que lo generado y lo editado a mano sean intercambiables.
 */

export const RULE_TYPES = [
  "max_un_tono_de_familia",
  "no_combinar_materiales",
  "requiere_capa_abierta",
  "protagonista_unico",
  "evitar_color_cerca_cara",
  "fit_minimo",
  "otra",
] as const;
export type RuleType = (typeof RULE_TYPES)[number];

/** Para el editor: nombre, parámetro principal (si tiene) y ejemplo. */
export const RULE_TYPE_INFO: Record<
  RuleType,
  { label: string; param?: { clave: string; label: string; ejemplo: string }; ejemplo: string }
> = {
  max_un_tono_de_familia: {
    label: "Un solo tono por familia de color",
    param: { clave: "familia", label: "Familia", ejemplo: "verde" },
    ejemplo: "No juntar dos verdes distintos en el mismo outfit",
  },
  no_combinar_materiales: {
    label: "No combinar materiales",
    param: { clave: "materiales", label: "Materiales", ejemplo: "jean + jean" },
    ejemplo: "Nada de jean con jean",
  },
  requiere_capa_abierta: {
    label: "Necesita una capa abierta encima",
    param: { clave: "prenda", label: "Cuando lleve", ejemplo: "buzo de punto ajustado" },
    ejemplo: "Con punto ajustado, siempre una sobrecamisa abierta",
  },
  protagonista_unico: {
    label: "Una sola prenda protagonista",
    param: { clave: "prenda", label: "Protagonista", ejemplo: "tenis llamativos" },
    ejemplo: "Si llevo tenis llamativos, el resto neutro",
  },
  evitar_color_cerca_cara: {
    label: "Evitar un color cerca de la cara",
    param: { clave: "color", label: "Color", ejemplo: "amarillo" },
    ejemplo: "Nada amarillo en camisas ni cuellos",
  },
  fit_minimo: {
    label: "Fit mínimo",
    param: { clave: "detalle", label: "Qué y cuál", ejemplo: "tops: regular" },
    ejemplo: "Tops nunca slim: mínimo regular",
  },
  otra: { label: "Otra", ejemplo: "Camisa por dentro solo con cinturón" },
};

const Hex = z
  .string()
  .trim()
  .regex(/^#?[0-9a-fA-F]{6}$/, "Color inválido (usa #RRGGBB)")
  .transform((h) => `#${h.replace("#", "").toUpperCase()}`);

const name = z.string().trim().min(1).max(40);
const note = z.string().trim().max(160);

export const PaletteColorSchema = z
  .object({ nombre: name, hex: Hex, uso: note.default("") })
  .strict();
export const AvoidColorSchema = z
  .object({ nombre: name, hex: Hex, motivo: note.default("") })
  .strict();

export const ProfileRuleSchema = z
  .object({
    /** El servidor asigna uno si falta. */
    id: z.string().trim().min(1).max(24).optional(),
    tipo: z.enum(RULE_TYPES),
    params: z
      .array(
        z
          .object({ clave: z.string().trim().min(1).max(30), valor: z.string().trim().max(80) })
          .strict(),
      )
      .max(4)
      .default([])
      .transform((ps) => ps.filter((p) => p.valor)),
    texto: z.string().trim().min(1, "La regla necesita un texto").max(200),
    activa: z.boolean().default(true),
  })
  .strict();
export type ProfileRule = z.output<typeof ProfileRuleSchema>;

export const SUBTONES = ["calido", "frio", "neutro", "oliva"] as const;
export const CONTRASTS = ["bajo", "medio", "alto"] as const;
export const SUBTONE_LABELS: Record<(typeof SUBTONES)[number], string> = {
  calido: "Cálido",
  frio: "Frío",
  neutro: "Neutro",
  oliva: "Oliva",
};
export const CONTRAST_LABELS: Record<(typeof CONTRASTS)[number], string> = {
  bajo: "Bajo",
  medio: "Medio",
  alto: "Alto",
};

/** PUT/PATCH /v1/profile. En PATCH todos son opcionales; en PUT faltantes = vacíos. */
export const StyleProfileUpdateSchema = z
  .object({
    targetStyle: z.string().trim().max(300),
    priorities: z
      .array(z.string().trim().max(160))
      .max(6)
      .transform((xs) => xs.filter(Boolean))
      .pipe(z.array(z.string()).max(3, "Máximo 3 prioridades")),
    palette: z.array(PaletteColorSchema).max(16),
    avoid: z.array(AvoidColorSchema).max(8),
    subtone: z.enum(SUBTONES).nullable(),
    contrast: z.enum(CONTRASTS).nullable(),
    rules: z
      .array(ProfileRuleSchema)
      .max(20)
      .refine(
        (rs) =>
          new Set(rs.flatMap((r) => (r.id ? [r.id] : []))).size === rs.filter((r) => r.id).length,
        "Reglas con id repetido",
      ),
  })
  .partial()
  .strict();
export type StyleProfileUpdate = z.input<typeof StyleProfileUpdateSchema>;

/** Colores para agregar con un toque: tierras y neutros (los que suelen sumar en un clóset base). */
export const PALETTE_SUGGESTIONS = [
  { nombre: "camel", hex: "#C19A6B" },
  { nombre: "arena", hex: "#E8DFD1" },
  { nombre: "hueso", hex: "#F5F1EA" },
  { nombre: "verde oliva", hex: "#6B6B3A" },
  { nombre: "terracota", hex: "#B5654A" },
  { nombre: "café", hex: "#5C4033" },
  { nombre: "gris medio", hex: "#8A8A8A" },
  { nombre: "azul marino", hex: "#1F2A44" },
  { nombre: "negro", hex: "#1A1A1A" },
  { nombre: "blanco", hex: "#FFFFFF" },
  { nombre: "denim", hex: "#3B5B84" },
  { nombre: "vino", hex: "#6D2E3B" },
] as const;

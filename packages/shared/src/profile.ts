import { z } from "zod";
import { OCCASIONS, type Occasion } from "./enums.ts";

/** Lista de textos: recorta, quita vacíos y repetidos (sin distinguir mayúsculas). */
const textList = (maxItems: number, maxLen: number) =>
  z
    .array(z.string().trim().max(maxLen))
    .max(maxItems * 2)
    .transform((xs) => {
      const seen = new Set<string>();
      return xs.filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
    })
    .pipe(z.array(z.string()).max(maxItems));

const optSize = z
  .string()
  .trim()
  .max(10)
  .transform((v) => v.toUpperCase())
  .optional();

/** PATCH /v1/me: datos del onboarding (1.7), todos editables después. */
export const MeUpdateSchema = z
  .object({
    displayName: z.string().trim().max(60),
    heightCm: z.number().int().min(120).max(230).nullable(),
    sizes: z.object({ top: optSize, bottom: optSize, shoes: optSize }).strict(),
    monthlyBudgetCop: z.number().int().min(0).max(10_000_000),
    city: z.string().trim().min(1).max(80),
    weeklyOccasions: z.partialRecord(z.enum(OCCASIONS), z.number().int().min(0).max(7)),
    stylesLiked: textList(20, 80),
    stylesDisliked: textList(20, 80),
    references: textList(20, 300),
    preferredStores: textList(20, 60),
    declaredRules: textList(20, 200),
    /** Marca el onboarding como completo (fija onboardedAt la primera vez). */
    completeOnboarding: z.literal(true),
  })
  .partial()
  .strict();
export type MeUpdate = z.input<typeof MeUpdateSchema>;

export const OCCASION_LABELS: Record<Occasion, string> = {
  ESTUDIO: "Estudio",
  CLIENTES: "Reuniones con clientes",
  SALIDA: "Salidas",
  CASUAL: "Casual / en casa",
  EVENTO: "Eventos",
  DEPORTE: "Deporte",
};

/** Sugerencias para tocar en vez de escribir (el usuario puede agregar las suyas). */
export const STYLE_SUGGESTIONS = [
  "minimalista",
  "old money",
  "urbano",
  "smart casual",
  "clásico",
  "streetwear",
  "deportivo",
  "workwear",
  "preppy",
  "boho",
  "monocromático",
  "tonos tierra",
  "oversize",
  "estampados grandes",
  "logos visibles",
  "colores neón",
] as const;

export const STORE_SUGGESTIONS = [
  "Koaj",
  "H&M",
  "Pull&Bear",
  "Zara",
  "Bershka",
  "Arturo Calle",
  "Tennis",
  "Studio F",
  "Mango",
  "Falabella",
  "Uniqlo",
  "Segunda mano",
] as const;

export const RULE_EXAMPLES = [
  "Máximo un color fuerte por outfit",
  "Nunca negro con azul oscuro",
  "Zapatos y cinturón del mismo tono",
  "Siempre una capa abierta encima",
  "Nada ajustado en las piernas",
  "Una sola prenda protagonista",
] as const;

/** Versión del texto de consentimiento. Si cambia lo que se hace con los datos, se sube y se vuelve a pedir. */
export const CONSENT_VERSION = 1;

/** POST /v1/me/consent: el servicio es obligatorio para usar la app; investigación es aparte y opcional. */
export const ConsentSchema = z
  .object({
    service: z.literal(true, "Necesitas aceptar para usar la app"),
    research: z.boolean().default(false),
  })
  .strict();

/** DELETE /v1/me/data exige escribir esta palabra: evita borrados accidentales. */
export const DELETE_CONFIRM_WORD = "BORRAR";

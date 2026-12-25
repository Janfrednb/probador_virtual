// Esquemas de salida de la IA para la Fase 2.
// Los usa el backend con zodOutputFormat() (structured outputs) y para volver a validar,
// y el frontend para tipar las tarjetas.
// Nota: structured outputs no soporta todas las restricciones de JSON Schema
// (por ejemplo min/max numéricos); las que no soporta las valida Zod en el backend
// después de recibir la respuesta. Verificar con la versión del SDK al implementar.

import { z } from "zod";
import { GARMENT_CATEGORIES } from "../enums.ts";

export const PROMPT_VERSIONS = {
  tagGarment: "tag-garment@2",
  styleProfile: "style-profile@1",
  evaluateOutfit: "evaluate-outfit@1",
} as const;

const Category = z.enum(GARMENT_CATEGORIES);
const Fit = z.enum(["slim", "regular", "relaxed", "boxy", "oversize"]);
const Occasion = z.enum(["ESTUDIO", "CLIENTES", "SALIDA", "CASUAL", "EVENTO", "DEPORTE"]);
const Confidence = z.number(); // 0..1 (validado aparte)
const Hex = z.string(); // "#RRGGBB"
const GarmentCode = z.string(); // C14, P4, Ch3, Z4, A5 (validado contra inventario)

const PhotoQuality = z.object({
  ok: z.boolean(),
  problemas: z.array(
    z.enum([
      "oscura",
      "borrosa",
      "recortada",
      "varias_prendas",
      "no_es_prenda",
      "cuerpo_incompleto",
    ]),
  ),
});

// ───────── 4.2 Etiquetar prenda ─────────
export const TagGarmentSchema = z.object({
  calidad_foto: PhotoQuality,
  categoria: Category,
  subcategoria: z.string(),
  color_principal: z.object({ nombre: z.string(), hex: Hex }),
  colores_secundarios: z.array(z.string()),
  estampado: z.enum(["liso", "rayas", "cuadros", "grafico", "otro"]),
  fit: Fit,
  tela_aparente: z.string(),
  formalidad: z.number().int(), // 1..5
  temporada: z.array(z.string()),
  notas_uso: z.string(),
  marca_visible: z.string().nullable(),
  talla_visible: z.string().nullable(),
  confianza: z.object({ categoria: Confidence, fit: Confidence, tela: Confidence }),
});
export type TagGarmentResult = z.infer<typeof TagGarmentSchema>;

// ───────── 4.3 Perfil base ─────────
export const StyleRuleSchema = z.object({
  id: z.string(),
  tipo: z.enum([
    "max_un_tono_de_familia",
    "no_combinar_materiales",
    "requiere_capa_abierta",
    "protagonista_unico",
    "evitar_color_cerca_cara",
    "fit_minimo",
    "otra",
  ]),
  // params como lista clave/valor: structured outputs necesita objetos con propiedades fijas
  params: z.array(z.object({ clave: z.string(), valor: z.string() })),
  texto: z.string(),
});
export type StyleRule = z.infer<typeof StyleRuleSchema>;

const ColorSwatch = z.object({ nombre: z.string(), hex: Hex });

export const StyleProfileSchema = z.object({
  calidad_fotos: z.array(
    z.object({
      tipo: z.enum(["BODY_FRONT", "BODY_SIDE", "FACE_FRONT", "FACE_PROFILE"]),
      ok: z.boolean(),
      problema: z.string().nullable(),
    }),
  ),
  proporciones: z.object({
    observaciones: z.array(z.string()),
    recomendaciones: z.array(
      z.object({ aspecto: z.string(), recomendacion: z.string(), por_que: z.string() }),
    ),
  }),
  colorimetria: z.object({
    subtono: z.enum(["calido", "frio", "neutro", "oliva"]),
    contraste: z.enum(["bajo", "medio", "alto"]),
    confianza: Confidence,
    paleta: z.array(ColorSwatch.extend({ uso: z.string() })),
    evitar: z.array(ColorSwatch.extend({ motivo: z.string() })),
    nota_luz: z.string(),
  }),
  forma_cara: z.object({
    forma: z.enum([
      "ovalada",
      "redonda",
      "cuadrada",
      "rectangular",
      "diamante",
      "corazon",
      "triangular",
    ]),
    confianza: Confidence,
    implicaciones: z.array(z.string()),
  }),
  estilo_objetivo: z.string(),
  prioridades: z.array(z.string()), // exactamente 3 (validado aparte)
  reglas: z.array(StyleRuleSchema),
  resumen_contexto: z.string(),
  siguiente_paso: z.string(),
});
export type StyleProfileResult = z.infer<typeof StyleProfileSchema>;

// ───────── 4.4 Evaluar outfit ─────────
export const OutfitEvaluationSchema = z.object({
  veredicto: z.enum(["funciona", "funciona_con_ajustes", "no_funciona"]),
  titular: z.string(),
  lo_que_esta_bien: z.array(z.string()),
  ajustes: z.array(
    z.object({
      accion: z.string(),
      tipo: z.enum(["con_lo_puesto", "cambiar_prenda", "modisteria", "comprar"]),
      prenda: GarmentCode.nullable(),
      reemplazo: GarmentCode.nullable(),
      impacto: z.enum(["alto", "medio", "bajo"]),
    }),
  ),
  prendas_usadas: z.array(GarmentCode),
  prendas_no_identificadas: z.array(z.string()),
  reglas_incumplidas: z.array(z.string()), // ids de StyleRule
  ocasion_ideal: z.array(Occasion),
  calidad_foto: PhotoQuality,
  siguiente_paso: z.string(),
});
export type OutfitEvaluationResult = z.infer<typeof OutfitEvaluationSchema>;

// Validaciones que structured outputs no garantiza: se aplican tras recibir la respuesta.
export function postValidate<T extends object>(
  result: T,
  opts: { inventoryCodes?: Set<string> } = {},
): { result: T; warnings: string[] } {
  const warnings: string[] = [];
  const codes = opts.inventoryCodes;
  if (codes && "prendas_usadas" in result && Array.isArray(result.prendas_usadas)) {
    const unknown = (result.prendas_usadas as string[]).filter((c) => !codes.has(c));
    if (unknown.length) {
      warnings.push(`Códigos inexistentes descartados: ${unknown.join(", ")}`);
      (result as { prendas_usadas: string[] }).prendas_usadas = (
        result.prendas_usadas as string[]
      ).filter((c) => codes.has(c));
    }
  }
  return { result, warnings };
}

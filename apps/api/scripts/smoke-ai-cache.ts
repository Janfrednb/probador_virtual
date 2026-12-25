/**
 * Criterio de la 2.2: dos llamadas seguidas con el mismo PERFIL + INVENTARIO → la segunda
 * lee del caché (cache_read_input_tokens > 0). Usa un clóset inventado: no toca la base de
 * datos ni datos reales. Hace 2 llamadas cortas a Claude (cuesta unos centavos).
 *
 *   corepack pnpm --filter @pv/api smoke:ai-cache
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { GarmentFit } from "@prisma/client";
import {
  contextBlocks,
  type InventoryInput,
  type ProfileInput,
} from "../src/modules/ai/context.ts";
import { runStructured, type AiCallLogRow } from "../src/modules/ai/service.ts";

const profile: ProfileInput = {
  heightCm: 165,
  sizes: { top: "S", bottom: "8", shoes: "37" },
  monthlyBudgetCop: 150000,
  city: "Medellín",
  country: "CO",
  climate: "TEMPLADO_LLUVIOSO",
  weeklyOccasions: { CLIENTES: 4, SALIDA: 1 },
  stylesLiked: ["minimalista", "ejecutiva relajada"],
  stylesDisliked: ["estampados grandes"],
  references: [],
  preferredStores: ["Koaj", "Zara", "Pull&Bear"],
  declaredRules: ["no dos estampados juntos"],
  styleProfile: null,
};

const colors = ["negro", "blanco", "beige", "camel", "azul marino", "gris", "oliva", "vino"];
const kinds: [string, string[]][] = [
  ["C", ["blusa de seda", "camisa blanca", "camiseta básica", "suéter delgado", "top de punto"]],
  ["P", ["pantalón sastre", "jean recto", "falda midi", "pantalón ancho"]],
  ["Ch", ["blazer", "gabardina", "chaqueta de jean"]],
  ["Z", ["mocasines", "tacón bajo", "tenis blancos", "botines"]],
  ["A", ["bolso grande", "cinturón de cuero", "aretes dorados"]],
];
const fits: GarmentFit[] = ["SLIM", "REGULAR", "RELAXED"];
const garments: InventoryInput[] = kinds.flatMap(([prefix, types]) =>
  Array.from({ length: 14 }, (_, i) => ({
    code: `${prefix}${i + 1}`,
    status: "ACTIVE" as const,
    subcategory: types[i % types.length]!,
    primaryColor: colors[i % colors.length]!,
    secondaryColors: [],
    pattern: "liso",
    fit: fits[i % fits.length]!,
    fabric: "algodón",
    formality: (i % 5) + 1,
    seasons: ["lluvia"],
    wearCount: i,
    lastWornAt: null,
  })),
);

const logs: AiCallLogRow[] = [];
const deps = { client: new Anthropic(), log: async (row: AiCallLogRow) => logs.push(row) };
const blocks = contextBlocks(profile, garments);
const call = (instruction: string) =>
  runStructured(deps, {
    task: "plan_trip",
    promptVersion: "smoke-cache@1",
    userId: null,
    system: "Eres el asesor de imagen de la app. Responde solo con el JSON pedido.",
    contextBlocks: blocks,
    instruction,
    schema: z.object({ codes: z.array(z.string()).max(5) }),
    effort: "low",
    maxTokens: 2000,
  });

await call("Elige 3 códigos del INVENTARIO para una reunión con clientes.");
await call("Elige 3 códigos del INVENTARIO para una cena informal.");

for (const [i, l] of logs.entries()) {
  console.log(
    `llamada ${i + 1}: entrada=${l.inputTokens} escritura_cache=${l.cacheWriteTokens} lectura_cache=${l.cacheReadTokens} salida=${l.outputTokens} ${l.latencyMs} ms`,
  );
}
const second = logs.at(-1)!;
if (second.cacheReadTokens > 0) console.log("OK: la segunda llamada leyó del caché");
else {
  console.error("FALLO: la segunda llamada no leyó del caché");
  process.exit(1);
}

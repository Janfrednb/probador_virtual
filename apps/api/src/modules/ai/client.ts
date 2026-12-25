import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "../../lib/prisma.ts";
import { HttpError } from "../../lib/errors.ts";
import type { AiDeps } from "./service.ts";
import { assertAiQuota } from "./usage.ts";

let deps: AiDeps | undefined;

/**
 * Dependencias reales del AIService: cliente de Claude y log en AiCallLog.
 * Sin ANTHROPIC_API_KEY la API sigue funcionando; solo las funciones de IA responden 503.
 */
export function aiDeps(): AiDeps {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new HttpError(503, "ai_unavailable", "La IA todavía no está configurada en el servidor.");
  }
  deps ??= {
    client: new Anthropic(),
    log: (row) => prisma.aiCallLog.create({ data: row }),
    guard: (userId) => assertAiQuota(prisma, userId),
  };
  return deps;
}

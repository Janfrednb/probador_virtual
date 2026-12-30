import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

/**
 * AIService (2.1): el único punto que llama a Claude.
 * - Salida estructurada con Zod (`output_config.format`), validada otra vez al recibir.
 * - `refusal` → AiRefusalError sin reintento ciego; `max_tokens` → 1 reintento con el doble.
 * - Respuesta que no cumple el esquema → 1 reintento; si vuelve a fallar, AiSchemaError.
 * - Cada llamada real deja una fila en AiCallLog (tokens, caché, latencia).
 * - Fallback del servidor (`fallbacks: "default"`): si el clasificador de seguridad rechaza
 *   por error una foto de cuerpo, la misma llamada se reintenta en otro modelo.
 */

export const AI_MODEL = "claude-opus-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type AiTask =
  | "tag_garment"
  | "style_profile"
  | "evaluate_outfit"
  | "plan_trip"
  | "favorite_outfits"
  | "matches"
  | "plan_week"
  | "analyze_garment"
  | "chat"
  | "recreate_look"
  | "shopping_gaps"
  | "buy_filter"
  | "hair_beard";

export type AiEffort = "low" | "medium" | "high";

export interface AiImage {
  mediaType: "image/jpeg" | "image/webp" | "image/png";
  base64: string;
}

export interface AiCallLogRow {
  userId: string | null;
  task: AiTask;
  model: string;
  promptVersion: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  latencyMs: number;
  stopReason: string | null;
  ok: boolean;
}

/** Lo mínimo del SDK que usa el servicio; en los tests se pasa uno simulado. */
export interface AiClient {
  beta: { messages: { create: Anthropic["beta"]["messages"]["create"] } };
}

export interface AiDeps {
  client: AiClient;
  log: (row: AiCallLogRow) => Promise<unknown>;
  /** Antes de cada llamada (2.13: tope diario). Lanza para no llamar. */
  guard?: (userId: string) => Promise<void>;
}

export interface RunStructuredOpts<T extends z.ZodType> {
  task: AiTask;
  promptVersion: string;
  userId: string | null;
  system: string;
  /** Bloques estables (PERFIL, INVENTARIO) con cache_control, ya armados por ContextBuilder. */
  contextBlocks?: Anthropic.Beta.BetaTextBlockParam[];
  images?: AiImage[];
  instruction: string;
  schema: T;
  effort: AiEffort;
  maxTokens: number;
}

export class AiRefusalError extends Error {
  readonly task: AiTask;
  constructor(task: AiTask) {
    super("No pude analizar esto. Prueba con otra foto o cambia la petición.");
    this.task = task;
  }
}

export class AiSchemaError extends Error {
  readonly task: AiTask;
  constructor(task: AiTask) {
    super("La IA no devolvió una respuesta válida. Intenta de nuevo en un momento.");
    this.task = task;
  }
}

export async function runStructured<T extends z.ZodType>(
  deps: AiDeps,
  opts: RunStructuredOpts<T>,
): Promise<z.infer<T>> {
  let maxTokens = opts.maxTokens;
  let schemaRetries = 1;
  let tokenRetries = 1;

  for (;;) {
    if (opts.userId && deps.guard) await deps.guard(opts.userId);
    const started = Date.now();
    // create (no parse): así un JSON inválido no lanza antes de registrar los tokens.
    const response = await deps.client.beta.messages.create({
      stream: false,
      model: AI_MODEL,
      max_tokens: maxTokens,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      system: opts.system,
      output_config: { effort: opts.effort, format: betaZodOutputFormat(opts.schema) },
      messages: [{ role: "user", content: buildContent(opts) }],
    });
    const latencyMs = Date.now() - started;

    const parsed = opts.schema.safeParse(readJson(response.content));
    const ok =
      response.stop_reason !== "refusal" && response.stop_reason !== "max_tokens" && parsed.success;
    await deps.log({
      userId: opts.userId,
      task: opts.task,
      model: response.model,
      promptVersion: opts.promptVersion,
      inputTokens: response.usage.input_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      outputTokens: response.usage.output_tokens,
      latencyMs,
      stopReason: response.stop_reason,
      ok,
    });

    if (response.stop_reason === "refusal") throw new AiRefusalError(opts.task);
    if (response.stop_reason === "max_tokens") {
      if (tokenRetries-- > 0) {
        maxTokens *= 2;
        continue;
      }
      throw new AiSchemaError(opts.task);
    }
    if (parsed.success) return parsed.data;
    if (schemaRetries-- > 0) continue;
    throw new AiSchemaError(opts.task);
  }
}

/**
 * Texto final de la respuesta como JSON. Si hubo fallback, lo que cuenta es lo que escribió
 * el último modelo: los bloques de texto después del último bloque `fallback`.
 */
export function readJson(content: Anthropic.Beta.BetaContentBlock[]): unknown {
  const lastFallback = content.map((b) => b.type).lastIndexOf("fallback");
  const text = content
    .slice(lastFallback + 1)
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function buildContent(opts: RunStructuredOpts<z.ZodType>): Anthropic.Beta.BetaContentBlockParam[] {
  return [
    ...(opts.contextBlocks ?? []),
    ...(opts.images ?? []).map((img): Anthropic.Beta.BetaImageBlockParam => ({
      type: "image",
      source: { type: "base64", media_type: img.mediaType, data: img.base64 },
    })),
    { type: "text", text: opts.instruction },
  ];
}

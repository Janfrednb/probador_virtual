import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  AiRefusalError,
  AiSchemaError,
  runStructured,
  type AiCallLogRow,
  type AiClient,
} from "./service.ts";

const Schema = z.object({ color: z.string(), formality: z.number().int().min(1).max(5) });

/** Cliente simulado: devuelve las respuestas en orden y guarda las peticiones. */
function fake(replies: { stop: string; content: unknown[] }[]) {
  const calls: Record<string, unknown>[] = [];
  const logs: AiCallLogRow[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Record<string, unknown>) => {
          calls.push(params);
          const r = replies[calls.length - 1];
          if (!r) throw new Error("llamada de más");
          return {
            model: "claude-opus-5-5",
            stop_reason: r.stop,
            content: r.content,
            usage: {
              input_tokens: 100,
              output_tokens: 20,
              cache_read_input_tokens: 80,
              cache_creation_input_tokens: 0,
            },
          };
        },
      },
    },
  } as unknown as AiClient;
  return { deps: { client, log: async (row: AiCallLogRow) => logs.push(row) }, calls, logs };
}

const text = (t: string) => ({ type: "text", text: t });
const opts = {
  task: "tag_garment" as const,
  promptVersion: "tag-garment@1",
  userId: "u1",
  system: "sistema",
  instruction: "etiqueta",
  schema: Schema,
  effort: "low" as const,
  maxTokens: 2000,
};

test("respuesta válida: se devuelve tipada y deja 1 fila de log con tokens", async () => {
  const f = fake([{ stop: "end_turn", content: [text('{"color":"beige","formality":2}')] }]);
  const out = await runStructured(f.deps, opts);
  assert.deepEqual(out, { color: "beige", formality: 2 });
  assert.equal(f.calls.length, 1);
  assert.equal(f.logs.length, 1);
  assert.equal(f.logs[0]!.ok, true);
  assert.equal(f.logs[0]!.cacheReadTokens, 80);
  assert.equal(f.calls[0]!.fallbacks, "default");
});

test("respuesta inválida → 1 reintento → error controlado; cada intento queda en el log", async () => {
  const bad = { stop: "end_turn", content: [text('{"color":"beige","formality":9}')] };
  const f = fake([bad, { stop: "end_turn", content: [text("no es json")] }]);
  await assert.rejects(runStructured(f.deps, opts), AiSchemaError);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(
    f.logs.map((l) => l.ok),
    [false, false],
  );
});

test("inválida y luego válida: el reintento arregla", async () => {
  const f = fake([
    { stop: "end_turn", content: [text("{}")] },
    { stop: "end_turn", content: [text('{"color":"negro","formality":4}')] },
  ]);
  assert.deepEqual(await runStructured(f.deps, opts), { color: "negro", formality: 4 });
});

test("refusal: error amable, sin reintentar", async () => {
  const f = fake([{ stop: "refusal", content: [] }]);
  await assert.rejects(runStructured(f.deps, opts), AiRefusalError);
  assert.equal(f.calls.length, 1);
  assert.equal(f.logs[0]!.stopReason, "refusal");
});

test("max_tokens: 1 reintento con el doble de tokens", async () => {
  const f = fake([
    { stop: "max_tokens", content: [text('{"color":"be')] },
    { stop: "end_turn", content: [text('{"color":"beige","formality":2}')] },
  ]);
  await runStructured(f.deps, opts);
  assert.deepEqual(
    f.calls.map((c) => c.max_tokens),
    [2000, 4000],
  );
});

test("con fallback se lee solo lo que escribió el último modelo", async () => {
  const f = fake([
    {
      stop: "end_turn",
      content: [
        text('{"color":"ro'),
        { type: "fallback", from: { model: "a" }, to: { model: "b" } },
        text('{"color":"rojo","formality":3}'),
      ],
    },
  ]);
  assert.deepEqual(await runStructured(f.deps, opts), { color: "rojo", formality: 3 });
});

test("2.13: el guard corre antes de llamar y puede impedir la llamada", async () => {
  const ok = { stop: "end_turn", content: [text('{"color":"beige","formality":2}')] };
  const f = fake([ok]);
  const blocked = {
    ...f.deps,
    guard: async () => {
      throw new Error("tope");
    },
  };
  await assert.rejects(runStructured(blocked, opts), /tope/);
  assert.equal(f.calls.length, 0);
  // Sin userId (scripts internos) no se aplica
  await runStructured(blocked, { ...opts, userId: null });
  assert.equal(f.calls.length, 1);
});

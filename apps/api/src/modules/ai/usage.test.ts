import { test } from "node:test";
import assert from "node:assert/strict";
import { colombiaDayStart, colombiaMonthStart, costUsd } from "./usage.ts";

test("el día empieza a medianoche de Colombia (UTC-5)", () => {
  // 25 dic, 23:30 en Bogotá = 26 dic 04:30 UTC → sigue siendo el 25 en Colombia
  assert.equal(
    colombiaDayStart(new Date("2026-12-26T04:30:00Z")).toISOString(),
    "2026-12-25T05:00:00.000Z",
  );
  // 26 dic 00:10 en Bogotá → ya es el 26
  assert.equal(
    colombiaDayStart(new Date("2026-12-26T05:10:00Z")).toISOString(),
    "2026-12-26T05:00:00.000Z",
  );
  assert.equal(
    colombiaMonthStart(new Date("2027-01-01T03:00:00Z")).toISOString(),
    "2026-12-01T05:00:00.000Z",
  );
});

test("costo: precios de Opus 5.5 por millón de tokens", () => {
  const c = costUsd({
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    cacheWriteTokens: 1_000_000,
  });
  assert.equal(Math.round(c * 100) / 100, 4 + 20 + 0.2 + 5);
});

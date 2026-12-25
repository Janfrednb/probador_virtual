import { test } from "node:test";
import assert from "node:assert/strict";
import type { OutfitEvaluationResult } from "@pv/shared/ai";
import { sanitizeEvaluation } from "./service.ts";
import { colombiaToday } from "../outfits/outfits.ts";

const r: OutfitEvaluationResult = {
  veredicto: "funciona_con_ajustes",
  titular: "Buena base",
  lo_que_esta_bien: ["a", "b", "c", "d", "e"],
  ajustes: [
    {
      accion: "Cambia el pantalón",
      tipo: "cambiar_prenda",
      prenda: "p1",
      reemplazo: "P9",
      impacto: "alto",
    },
  ],
  prendas_usadas: ["C1", "c1", "P1", "Z7"],
  prendas_no_identificadas: ["correa café"],
  reglas_incumplidas: ["r1", "r99"],
  ocasion_ideal: ["CASUAL"],
  calidad_foto: { ok: true, problemas: [] },
  siguiente_paso: "x",
};

test("2.10: solo quedan códigos del inventario y reglas del perfil", () => {
  const { result, dropped } = sanitizeEvaluation(r, new Set(["C1", "P1"]), new Set(["r1"]));
  assert.deepEqual(result.prendas_usadas, ["C1", "P1"]);
  assert.equal(result.ajustes[0]!.prenda, "P1");
  assert.equal(result.ajustes[0]!.reemplazo, null);
  assert.deepEqual(result.reglas_incumplidas, ["r1"]);
  assert.equal(result.lo_que_esta_bien.length, 4);
  assert.deepEqual(dropped.sort(), ["P9", "Z7"]);
});

test("'hoy' es el día de Colombia", () => {
  assert.equal(
    colombiaToday(new Date("2026-12-26T03:00:00Z")).toISOString(),
    "2026-12-25T00:00:00.000Z",
  );
  assert.equal(
    colombiaToday(new Date("2026-12-26T06:00:00Z")).toISOString(),
    "2026-12-26T00:00:00.000Z",
  );
});

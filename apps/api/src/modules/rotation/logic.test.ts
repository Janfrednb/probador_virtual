import { test } from "node:test";
import assert from "node:assert/strict";
import type { MatchGarment } from "../matches/candidates.ts";
import { costPerUse, idleDays, partnerCounts, planAlerts, type ExistingAlert } from "./logic.ts";

const NOW = new Date("2027-03-01T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

test("idleDays: desde el último uso o desde que entró al clóset", () => {
  assert.equal(
    idleDays({ lastWornAt: daysAgo(10), statusChangedAt: null, createdAt: daysAgo(200) }, NOW),
    10,
  );
  assert.equal(
    idleDays({ lastWornAt: null, statusChangedAt: daysAgo(40), createdAt: daysAgo(200) }, NOW),
    40,
  );
  assert.equal(
    idleDays({ lastWornAt: null, statusChangedAt: null, createdAt: daysAgo(5) }, NOW),
    5,
  );
});

const alert = (over: Partial<ExistingAlert>): ExistingAlert => ({
  id: "a1",
  garmentId: "g1",
  type: "ROTATE_30D",
  status: "OPEN",
  snoozedTo: null,
  ...over,
});

test("alertas: 30 y 90 días, sin duplicar la abierta", () => {
  const r = planAlerts(
    [
      { id: "g1", idle: 10 },
      { id: "g2", idle: 35 },
      { id: "g3", idle: 120 },
    ],
    [],
    NOW,
  );
  assert.deepEqual(r.create, [
    { garmentId: "g2", type: "ROTATE_30D" },
    { garmentId: "g3", type: "DECIDE_90D" },
  ]);
  const again = planAlerts([{ id: "g1", idle: 35 }], [alert({})], NOW);
  assert.deepEqual(again.create, []);
});

test("alertas: a los 90 días se escala y se cierra la de 30", () => {
  const r = planAlerts([{ id: "g1", idle: 95 }], [alert({})], NOW);
  assert.deepEqual(r.create, [{ garmentId: "g1", type: "DECIDE_90D" }]);
  assert.deepEqual(r.resolve, [{ id: "a1", why: "escalada" }]);
});

test("alertas: una pausa vigente calla; vencida, vuelve a avisar", () => {
  const paused = alert({ status: "SNOOZED", snoozedTo: daysAgo(-5) });
  assert.deepEqual(planAlerts([{ id: "g1", idle: 40 }], [paused], NOW).create, []);
  const expired = alert({ status: "SNOOZED", snoozedTo: daysAgo(1) });
  assert.equal(planAlerts([{ id: "g1", idle: 40 }], [expired], NOW).create.length, 1);
  const decidePaused = alert({ type: "DECIDE_90D", status: "RESOLVED", snoozedTo: daysAgo(-10) });
  assert.deepEqual(planAlerts([{ id: "g1", idle: 40 }], [decidePaused], NOW).create, []);
});

test("alertas: si la volvió a usar, se cierran", () => {
  const r = planAlerts(
    [{ id: "g1", idle: 2 }],
    [alert({}), alert({ id: "a2", status: "SNOOZED" })],
    NOW,
  );
  assert.deepEqual(r.resolve, [
    { id: "a1", why: "usada" },
    { id: "a2", why: "usada" },
  ]);
});

const g = (
  code: string,
  category: MatchGarment["category"],
  over: Partial<MatchGarment> = {},
): MatchGarment => ({
  id: code,
  code,
  category,
  subcategory: null,
  primaryColor: "blanco",
  pattern: "liso",
  fabric: null,
  formality: 3,
  seasons: [],
  lastWornAt: null,
  ...over,
});

test("huérfanas: cuenta con cuántas combina", () => {
  const closet = [
    g("C1", "TOP"),
    g("C2", "TOP", { pattern: "rayas" }),
    g("P1", "BOTTOM"),
    g("P2", "BOTTOM", { pattern: "cuadros" }),
    g("P3", "BOTTOM", { formality: 5 }),
    g("P4", "BOTTOM", { formality: 1 }),
  ];
  const n = partnerCounts(closet, []);
  assert.equal(n.get("C1"), 4);
  // C2 (rayas) choca con P2 (cuadros); C2 formalidad 3 sí combina con 1 y 5 (diferencia 2).
  assert.equal(n.get("C2"), 3);
  const rule = { tipo: "evitar_color_cerca_cara", params: [{ clave: "color", valor: "verde" }] };
  assert.equal(
    partnerCounts([g("C3", "TOP", { primaryColor: "verde" }), ...closet], [rule]).get("C3"),
    0,
  );
});

test("costo por uso", () => {
  assert.equal(costPerUse(120000, 0), 120000);
  assert.equal(costPerUse(120000, 4), 30000);
  assert.equal(costPerUse(null, 4), null);
});

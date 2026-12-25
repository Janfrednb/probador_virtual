import { test } from "node:test";
import assert from "node:assert/strict";
import { planInstruction, validatePlan, type PlanGarment, type PlanResult } from "./plan.ts";

const g = (code: string, category: PlanGarment["category"]): [string, PlanGarment] => [
  code,
  { id: `id-${code}`, code, category },
];
const inventory = new Map([
  g("C1", "TOP"),
  g("C2", "TOP"),
  g("P1", "BOTTOM"),
  g("P2", "BOTTOM"),
  g("V1", "DRESS"),
  g("Z1", "SHOES"),
  g("Z2", "SHOES"),
]);
const plan = (dias: PlanResult["dias"]): PlanResult => ({ dias, nota_maleta: "", faltantes: [] });
const day = (dia: number, prendas: string[]) => ({ dia, prendas, por_que: "ok" });

test("plan válido: códigos sin importar mayúsculas, vestido cuenta como pinta completa", () => {
  const v = validatePlan(plan([day(1, ["c1", "P1", "Z1"]), day(2, ["V1", "Z2"])]), {
    dayIndexes: [1, 2],
    inventory,
    banned: new Set(),
  });
  assert.deepEqual(v.problems, []);
  assert.deepEqual(
    v.days.map((d) => d.signature),
    ["C1+P1+Z1", "V1+Z2"],
  );
});

test("rechaza códigos inventados, pintas incompletas y de más", () => {
  const v = validatePlan(
    plan([day(1, ["C9", "P1"]), day(2, ["C1", "Z1"]), day(3, ["C1", "P1", "P2"])]),
    { dayIndexes: [1, 2, 3, 4], inventory, banned: new Set() },
  );
  assert.equal(v.problems.length, 4);
  assert.match(v.problems[0]!, /C9 no está/);
  assert.match(v.problems[1]!, /le falta/);
  assert.match(v.problems[2]!, /sobran/);
  assert.match(v.problems[3]!, /Falta el día 4/);
});

test("no repite pintas dentro del viaje ni de viajes anteriores; prendas sueltas sí", () => {
  const v = validatePlan(
    plan([day(1, ["C1", "P1", "Z1"]), day(2, ["Z1", "P1", "C1"]), day(3, ["C2", "P1", "Z1"])]),
    { dayIndexes: [1, 2, 3], inventory, banned: new Set(["C2+P1+Z1"]) },
  );
  assert.equal(v.problems.length, 2);
  assert.match(v.problems[0]!, /repite otra pinta/);
  assert.match(v.problems[1]!, /viaje anterior/);
});

test("un día vacío (el clóset no alcanzó) es válido", () => {
  const v = validatePlan(plan([day(1, [])]), { dayIndexes: [1], inventory, banned: new Set() });
  assert.deepEqual(v.problems, []);
  assert.equal(v.days[0]!.garments.length, 0);
});

test("instrucción: días con fecha y ocasión, prohibidas ordenadas, cambio de un día", () => {
  const trip = {
    destination: "Medellín",
    climate: "TEMPLADO",
    rain: true,
    notes: null,
    days: [
      { dayIndex: 1, date: new Date("2027-01-11T00:00:00Z"), occasion: "OFICINA" },
      { dayIndex: 2, date: new Date("2027-01-12T00:00:00Z"), occasion: "CLIENTES" },
    ],
  };
  const text = planInstruction(trip, new Set(["P1+V1", "C1+P1"]), { only: [2], keep: ["C2+P2"] });
  assert.match(text, /Clima: templado, con lluvia/);
  assert.match(text, /1 \(lun 11 ene\): Oficina/);
  assert.match(text, /2 \(mar 12 ene\): Reunión con clientes/);
  assert.match(text, /C1\+P1\nP1\+V1/);
  assert.match(text, /Cambia solo la pinta del día 2/);
});

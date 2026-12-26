import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCandidates, type MatchGarment } from "../matches/candidates.ts";
import { dayIndexOf, greedyWeek, validateWeek } from "./plan.ts";

const NOW = new Date("2026-12-27T12:00:00Z");
const g = (code: string, category: MatchGarment["category"], formality = 3): MatchGarment => ({
  id: `id-${code}`,
  code,
  category,
  subcategory: null,
  primaryColor: "blanco",
  pattern: "liso",
  fabric: null,
  formality,
  seasons: [],
  lastWornAt: NOW,
});
const garments = [
  g("C1", "TOP"),
  g("C2", "TOP"),
  g("C3", "TOP"),
  g("P1", "BOTTOM"),
  g("P2", "BOTTOM"),
  g("Z1", "SHOES"),
];
const inventory = new Map(garments.map((x) => [x.code, x]));
const base = { inventory, fixed: new Map(), banned: new Set<string>(), needShoes: true };
const day = (dia: number, prendas: string[]) => ({ dia, prendas, por_que: "ok" });

test("semana válida: arriba distinta en días seguidos, pantalón y zapatos se repiten", () => {
  const { days, problems } = validateWeek(
    {
      dias: [day(1, ["C1", "P1", "Z1"]), day(2, ["C2", "P1", "Z1"]), day(3, ["C1", "P2", "Z1"])],
      nota: "",
    },
    { ...base, targets: [1, 2, 3] },
  );
  assert.deepEqual(problems, []);
  assert.equal(days.length, 3);
});

test("semana inválida: misma camisa dos días seguidos o pinta repetida", () => {
  const r = validateWeek(
    {
      dias: [day(1, ["C1", "P1", "Z1"]), day(2, ["C1", "P2", "Z1"]), day(4, ["C1", "P1", "Z1"])],
      nota: "",
    },
    { ...base, targets: [1, 2, 4] },
  );
  assert.ok(r.problems.some((p) => p.includes("Día 2") && p.includes("día 1")));
  assert.ok(r.problems.some((p) => p.includes("Día 4") && p.includes("repite")));
});

test("cambiar un día respeta a sus vecinos fijos", () => {
  const fixed = new Map([
    [1, [inventory.get("C1")!, inventory.get("P1")!, inventory.get("Z1")!]],
    [3, [inventory.get("C2")!, inventory.get("P1")!, inventory.get("Z1")!]],
  ]);
  const bad = validateWeek(
    { dias: [day(2, ["C2", "P2", "Z1"])], nota: "" },
    { ...base, fixed, targets: [2] },
  );
  assert.equal(bad.days.length, 0);
  const ok = validateWeek(
    { dias: [day(2, ["C3", "P2", "Z1"])], nota: "" },
    { ...base, fixed, targets: [2] },
  );
  assert.equal(ok.days.length, 1);
});

test("respaldo sin IA: arma días sin repetir arriba en días seguidos", () => {
  const candidates = new Map([
    [
      "ESTUDIO" as const,
      generateCandidates({ garments, filters: { occasion: "ESTUDIO" }, now: NOW }),
    ],
  ]);
  const targets = [1, 2, 3, 4, 5].map((dayIndex) => ({ dayIndex, occasion: "ESTUDIO" as const }));
  const picks = greedyWeek(targets, candidates, new Map(), new Set());
  assert.equal(picks.length, 5);
  for (let i = 1; i < picks.length; i++) {
    const top = (p: (typeof picks)[number]) => p.garments.find((x) => x.category === "TOP")!.id;
    assert.notEqual(top(picks[i]!), top(picks[i - 1]!));
  }
  assert.equal(new Set(picks.map((p) => p.signature)).size, 5);
});

test("dayIndexOf: lunes = 1, domingo = 7", () => {
  assert.equal(dayIndexOf(new Date("2026-12-28T00:00:00Z")), 1);
  assert.equal(dayIndexOf(new Date("2027-01-03T00:00:00Z")), 7);
});

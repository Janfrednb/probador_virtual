import { test } from "node:test";
import assert from "node:assert/strict";
import type { MatchGarment } from "../matches/candidates.ts";
import { completeOutfits, impactOf, planMonths, type WishGarment } from "./plan.ts";
import { finalDecision, sanitizeIdeas } from "./shopping.ts";

const g = (
  code: string,
  category: MatchGarment["category"],
  color = "blanco",
  formality = 3,
): MatchGarment => ({
  id: `id-${code}`,
  code,
  category,
  subcategory: null,
  primaryColor: color,
  pattern: "liso",
  fabric: null,
  formality,
  seasons: [],
  lastWornAt: null,
});
const closet = [
  g("C1", "TOP"),
  g("C2", "TOP", "negro"),
  g("C3", "TOP", "azul"),
  g("P1", "BOTTOM", "azul oscuro"),
  g("Z1", "SHOES"),
];
const wish = (category: WishGarment["category"], color = "beige", formality = 3): WishGarment => ({
  category,
  subcategory: null,
  color,
  formality,
  pattern: "liso",
  fabric: null,
});

test("pintas completas: arriba × abajo con zapatos que sirvan", () => {
  assert.equal(completeOutfits(closet, []).length, 3);
  // Sin zapatos en el clóset, no se exigen.
  assert.equal(completeOutfits(closet.slice(0, 4), []).length, 3);
});

test("impacto: un pantalón nuevo abre pintas con cada parte de arriba", () => {
  const i = impactOf(wish("BOTTOM"), closet, []);
  assert.equal(i.newOutfits, 3);
  assert.deepEqual(i.combinesWith.TOP, ["C1", "C2", "C3"]);
  assert.equal(i.score, 3);
  // Una camiseta más abre 1 (solo hay un pantalón): vale menos.
  assert.equal(impactOf(wish("TOP"), closet, []).newOutfits, 1);
});

test("impacto: lo muy formal no combina con lo casual", () => {
  const casual = closet.map((x) => ({ ...x, formality: 1 }));
  const i = impactOf(wish("BOTTOM", "gris", 5), casual, []);
  assert.equal(i.newOutfits, 0);
  assert.equal(i.combinesCount, 0);
});

test("impacto: chaqueta complementa pintas que ya existen", () => {
  const i = impactOf(wish("OUTERWEAR", "camel"), closet, []);
  assert.equal(i.newOutfits, 0);
  assert.equal(i.improves, 3);
  assert.ok(i.score > 0 && i.score < 3);
});

test("impacto: se recalcula con el clóset (al vender, baja)", () => {
  const before = impactOf(wish("BOTTOM"), closet, []).newOutfits;
  const sold = closet.filter((x) => x.code !== "C3");
  assert.equal(impactOf(wish("BOTTOM"), sold, []).newOutfits, before - 1);
});

test("plan: nunca pasa del presupuesto mensual", () => {
  const items = [
    { id: "a", score: 5, priceMinCop: 60_000, priceMaxCop: 90_000 },
    { id: "b", score: 4, priceMinCop: 40_000, priceMaxCop: 60_000 },
    { id: "c", score: 3, priceMinCop: 20_000, priceMaxCop: 40_000 },
    { id: "d", score: 2, priceMinCop: 150_000, priceMaxCop: 220_000 },
    { id: "e", score: 0, priceMinCop: 10_000, priceMaxCop: 20_000 },
    { id: "f", score: 1, priceMinCop: null, priceMaxCop: null },
  ];
  const { months, unplanned } = planMonths(items, {
    budgetCop: 100_000,
    spentThisMonthCop: 0,
    year: 2026,
    month: 11,
  });
  for (const m of months) assert.ok(m.totalCop <= m.availableCop, m.month);
  assert.deepEqual(months[0]!.itemIds, ["a"]);
  assert.deepEqual(months[1]!.itemIds, ["b", "c"]);
  assert.equal(months[1]!.month, "2027-01-01");
  assert.deepEqual(Object.fromEntries(unplanned.map((u) => [u.id, u.reason])), {
    d: "over_budget",
    e: "no_impact",
    f: "no_price",
  });
});

test("plan: lo gastado este mes descuenta", () => {
  const { months } = planMonths([{ id: "a", score: 5, priceMinCop: 50_000, priceMaxCop: 70_000 }], {
    budgetCop: 100_000,
    spentThisMonthCop: 40_000,
    year: 2026,
    month: 11,
  });
  assert.deepEqual(months[0]!.itemIds, []);
  assert.deepEqual(months[1]!.itemIds, ["a"]);
});

test("decisión: el código manda en combinaciones y presupuesto", () => {
  assert.equal(finalDecision("comprar", 2, 50_000, 100_000).decision, "no_comprar");
  assert.equal(finalDecision("comprar", 8, 150_000, 100_000).decision, "comprar_en_descuento");
  assert.deepEqual(finalDecision("comprar", 8, 80_000, 100_000), {
    decision: "comprar",
    adjustment: null,
  });
  assert.equal(finalDecision("no_comprar", 0, null, 0).adjustment, null);
});

test("ideas: precios redondeados y ordenados, sin repetidas", () => {
  const idea = {
    descripcion: "Pantalón chino beige recto",
    categoria: "BOTTOM" as const,
    subcategoria: "chino",
    color: "Beige",
    formalidad: 9,
    estampado: "liso",
    tela: null,
    precio_min_cop: 119_900,
    precio_max_cop: 79_900,
    tiendas: ["Koaj", "Koaj", "Arturo Calle", "Zara", "H&M"],
    por_que: "Combina con C1 y C3",
  };
  const out = sanitizeIdeas({ ideas: [idea, idea] });
  assert.equal(out.length, 1);
  assert.equal(out[0]!.priceMinCop, 80_000);
  assert.equal(out[0]!.priceMaxCop, 120_000);
  assert.equal(out[0]!.formality, 5);
  assert.equal(out[0]!.color, "beige");
  assert.deepEqual(out[0]!.stores, ["Koaj", "Arturo Calle", "Zara"]);
});

test("decisión: en un clóset chico no exige más prendas de las que hay", () => {
  // 1 pantalón + 1 par de zapatos: una camiseta combina como mucho con 2.
  assert.equal(finalDecision("comprar", 2, 50_000, 100_000, 2).decision, "comprar");
  assert.equal(finalDecision("comprar", 0, 50_000, 100_000, 2).decision, "no_comprar");
});

test("impacto: otros zapatos dan opción a pintas que ya tenían zapatos", () => {
  const i = impactOf(wish("SHOES", "café"), closet, []);
  assert.equal(i.newOutfits, 0);
  assert.equal(i.improves, 3);
  assert.ok(i.score > 0);
});

test("plan: si el rango se pasa pero empieza dentro, va con tope (el mes entero)", () => {
  const { months, unplanned } = planMonths(
    [{ id: "p", score: 5, priceMinCop: 90_000, priceMaxCop: 160_000 }],
    { budgetCop: 150_000, spentThisMonthCop: 0, year: 2026, month: 11 },
  );
  assert.deepEqual(months[0]!.itemIds, ["p"]);
  assert.equal(months[0]!.caps.p, 150_000);
  assert.ok(months[0]!.totalCop <= months[0]!.availableCop);
  assert.equal(unplanned.length, 0);
});

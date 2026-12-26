import { test } from "node:test";
import assert from "node:assert/strict";
import {
  breaksRules,
  closetGap,
  generateCandidates,
  isForgotten,
  type MatchGarment,
} from "./candidates.ts";
import { computeAffinity, summarizeAffinity } from "./affinity.ts";

const NOW = new Date("2026-12-27T12:00:00Z");
let n = 0;
function g(code: string, over: Partial<MatchGarment> = {}): MatchGarment {
  const category = code.startsWith("Ch")
    ? "OUTERWEAR"
    : ({ C: "TOP", P: "BOTTOM", V: "DRESS", Z: "SHOES", A: "ACCESSORY" } as const)[code[0] as "C"];
  return {
    id: `id-${code}-${n++}`,
    code,
    category,
    subcategory: null,
    primaryColor: "blanco",
    pattern: "liso",
    fabric: null,
    formality: 3,
    seasons: [],
    lastWornAt: NOW,
    ...over,
  };
}

const closet = () => [
  g("C1", { primaryColor: "blanco" }),
  g("C2", { primaryColor: "azul claro" }),
  g("C3", { primaryColor: "verde oliva", formality: 2 }),
  g("P1", { primaryColor: "beige" }),
  g("P2", { primaryColor: "azul", fabric: "denim", subcategory: "jean recto" }),
  g("Z1", { primaryColor: "blanco", formality: 2 }),
  g("Z2", { primaryColor: "café", formality: 4 }),
  g("Ch1", { primaryColor: "camel", formality: 4 }),
];

test("candidatos: pintas completas, sin repetir y con zapatos", () => {
  const cs = generateCandidates({ garments: closet(), filters: {}, now: NOW });
  assert.ok(cs.length >= 6);
  assert.equal(new Set(cs.map((c) => c.signature)).size, cs.length);
  for (const c of cs) {
    const cats = c.garments.map((x) => x.category);
    assert.ok(cats.includes("SHOES"));
    assert.ok((cats.includes("TOP") && cats.includes("BOTTOM")) || cats.includes("DRESS"));
  }
});

test("candidatos: excluye firmas ya vistas", () => {
  const first = generateCandidates({ garments: closet(), filters: {}, now: NOW });
  const again = generateCandidates({
    garments: closet(),
    filters: {},
    now: NOW,
    exclude: new Set(first.map((c) => c.signature)),
  });
  assert.ok(again.every((c) => !first.some((f) => f.signature === c.signature)));
});

test("filtro de ocasión: nada muy casual para clientes", () => {
  const cs = generateCandidates({
    garments: closet(),
    filters: { occasion: "CLIENTES" },
    now: NOW,
  });
  assert.ok(cs.length > 0);
  assert.ok(cs.every((c) => !c.garments.some((x) => x.code === "C3")));
});

test("filtro de calor: sin chaqueta; frío: la prefiere", () => {
  const hot = generateCandidates({ garments: closet(), filters: { climate: "CALOR" }, now: NOW });
  assert.ok(hot.every((c) => !c.garments.some((x) => x.category === "OUTERWEAR")));
  const cold = generateCandidates({ garments: closet(), filters: { climate: "FRIO" }, now: NOW });
  assert.equal(
    cold[0]!.garments.some((x) => x.category === "OUTERWEAR"),
    true,
  );
});

test('"no uso hace rato": cada pinta lleva al menos una prenda olvidada', () => {
  const garments = closet();
  garments.find((x) => x.code === "P1")!.lastWornAt = null;
  const cs = generateCandidates({ garments, filters: { forgotten: true }, now: NOW });
  assert.ok(cs.length > 0);
  assert.ok(cs.every((c) => c.garments.some((x) => isForgotten(x, NOW))));
});

test("reglas del perfil: jean con jean y color cerca de la cara", () => {
  const jean = g("Ch9", { fabric: "denim", subcategory: "chaqueta de jean" });
  const p = closet().find((x) => x.code === "P2")!;
  const rule = {
    tipo: "no_combinar_materiales",
    params: [{ clave: "materiales", valor: "jean + jean" }],
  };
  assert.equal(breaksRules([jean, p], [rule]), true);
  assert.equal(breaksRules([jean, closet()[3]!], [rule]), false);
  const face = { tipo: "evitar_color_cerca_cara", params: [{ clave: "color", valor: "verde" }] };
  const cs = generateCandidates({ garments: closet(), filters: {}, now: NOW, rules: [face] });
  assert.ok(cs.every((c) => !c.garments.some((x) => x.code === "C3")));
});

test("lo aprendido sube lo que gustó y baja el par que no", () => {
  const garments = closet();
  const by = (c: string) => garments.find((x) => x.code === c)!;
  const sample = (like: boolean, codes: string[]) => ({
    like,
    at: NOW,
    garments: codes.map((c) => ({ id: by(c).id, code: c, color: by(c).primaryColor })),
  });
  const affinity = computeAffinity(
    [
      sample(true, ["C2", "P1", "Z2"]),
      sample(true, ["C2", "P1", "Z1"]),
      sample(false, ["C1", "P2", "Z1"]),
      sample(false, ["C1", "P2", "Z2"]),
    ],
    NOW,
  );
  const cs = generateCandidates({ garments, filters: {}, now: NOW, affinity });
  const rank = (a: string, b: string) =>
    cs.findIndex(
      (c) => c.garments.some((x) => x.code === a) && c.garments.some((x) => x.code === b),
    );
  assert.ok(rank("C2", "P1") >= 0 && rank("C2", "P1") < rank("C1", "P2"));
  const codeOf = new Map(garments.map((x) => [x.id, x.code]));
  const t = summarizeAffinity(affinity, codeOf, NOW);
  assert.equal(t.likes, 2);
  assert.ok(t.gusta.some((s) => s.includes("C2") && s.includes("P1")));
  assert.ok(t.noGusta.some((s) => s.includes("C1") && s.includes("P2")));
});

test("un swipe viejo pesa menos que uno reciente", () => {
  const old = computeAffinity(
    [
      {
        like: true,
        at: new Date("2026-08-01T00:00:00Z"),
        garments: [{ id: "a", code: "C1", color: null }],
      },
    ],
    NOW,
  );
  const fresh = computeAffinity(
    [{ like: true, at: NOW, garments: [{ id: "a", code: "C1", color: null }] }],
    NOW,
  );
  assert.ok(old.garment.get("a")! < fresh.garment.get("a")! / 2);
});

test("clóset muy pequeño: lo dice en vez de armar pintas repetidas", () => {
  assert.match(closetGap([g("C1"), g("P1")]) ?? "", /Necesito/);
  assert.equal(closetGap(closet()), null);
});

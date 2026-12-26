import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCandidates, type MatchGarment } from "./candidates.ts";
import { matchesInstruction, validatePicks, type MatchesResult } from "./generate.ts";

const NOW = new Date("2026-12-27T12:00:00Z");
function g(code: string, category: MatchGarment["category"], over: Partial<MatchGarment> = {}) {
  return {
    id: `id-${code}`,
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
  } satisfies MatchGarment;
}
const garments = [
  g("C1", "TOP"),
  g("C2", "TOP", { primaryColor: "azul" }),
  g("C3", "TOP", { primaryColor: "negro" }),
  g("P1", "BOTTOM", { primaryColor: "beige" }),
  g("P2", "BOTTOM", { primaryColor: "gris" }),
  g("Z1", "SHOES"),
];
const inventory = new Map(garments.map((x) => [x.code, x]));
const candidates = generateCandidates({ garments, filters: {}, now: NOW });
const ctx = {
  candidates,
  inventory,
  exclude: new Set<string>(),
  rules: [],
  needShoes: true,
  forgotten: false,
  now: NOW,
};
const pick = (
  i: number,
  prendas: string[],
  extra: Partial<MatchesResult["outfits"][number]> = {},
) => ({
  candidato: i,
  prendas,
  nombre: "Prueba",
  por_que: "Porque sí",
  protagonista: prendas[0]!,
  cambio: "",
  ...extra,
});

test("validatePicks: acepta un candidato tal cual y uno con un cambio", () => {
  const c1 = candidates[0]!.garments.map((x) => x.code);
  const top = candidates[0]!.garments.find((x) => x.category === "TOP")!.code;
  const other = ["C1", "C2", "C3"].find(
    (c) => c !== top && !candidates[0]!.garments.some((x) => x.code === c),
  )!;
  const swapped = c1.map((c) => (c === top ? other : c));
  const { picks } = validatePicks(
    { outfits: [pick(1, c1), pick(1, swapped, { cambio: "mejor contraste" })] },
    ctx,
  );
  // El segundo puede coincidir con otro candidato ya elegido, pero no se repite firma.
  assert.ok(picks.length >= 1);
  assert.equal(picks[0]!.source, "ai");
  assert.equal(picks[0]!.swapNote, null);
  if (picks[1]) assert.equal(picks[1].swapNote, "mejor contraste");
});

test("validatePicks: descarta códigos inventados, pintas incompletas y más de un cambio", () => {
  const { picks, problems } = validatePicks(
    {
      outfits: [
        pick(1, ["C9", "P1", "Z1"]),
        pick(1, ["C1", "Z1"]),
        pick(
          1,
          ["C2", "C3", "P2", "Z1"]
            .filter((c) => !candidates[0]!.garments.some((x) => x.code === c))
            .concat("Z1"),
        ),
        pick(99, ["C1", "P1", "Z1"]),
      ],
    },
    ctx,
  );
  assert.equal(picks.length, 0);
  assert.ok(problems.some((p) => p.includes("C9")));
  assert.ok(problems.some((p) => p.includes("99")));
});

test("validatePicks: no repite firmas ni devuelve lo ya votado", () => {
  const c1 = candidates[0]!;
  const { picks } = validatePicks(
    {
      outfits: [
        pick(
          1,
          c1.garments.map((x) => x.code),
        ),
        pick(
          1,
          c1.garments.map((x) => x.code),
        ),
      ],
    },
    { ...ctx, exclude: new Set([candidates[1]!.signature]) },
  );
  assert.equal(picks.length, 1);
  const again = validatePicks(
    {
      outfits: [
        pick(
          2,
          candidates[1]!.garments.map((x) => x.code),
        ),
      ],
    },
    {
      ...ctx,
      exclude: new Set([candidates[1]!.signature]),
    },
  );
  assert.equal(again.picks.length, 0);
});

test("instrucción: numera candidatos y marca olvidadas con el filtro", () => {
  const withOld = garments.map((x) => (x.code === "P2" ? { ...x, lastWornAt: null } : x));
  const cs = generateCandidates({ garments: withOld, filters: { forgotten: true }, now: NOW });
  const text = matchesInstruction(
    { forgotten: true, occasion: "CLIENTES" },
    cs,
    { gusta: ["C1 con P1"], noGusta: [] },
    5,
    NOW,
  );
  assert.match(text, /^FILTROS: ocasión: clientes, no uso hace rato/m);
  assert.match(text, /^1\. .*P2\*/m);
  assert.match(text, /Le gustó: C1 con P1/);
  assert.match(text, /Elige hasta 5/);
});

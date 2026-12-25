import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeLook, sanitizeTastes, type FavoriteLookResult } from "./favorites.ts";

const inventory = new Set(["C1", "C12", "P1", "Z1", "Ch1"]);

test("sanitizeLook: solo códigos del inventario; nunca inventados ni repetidos", () => {
  const r: FavoriteLookResult = {
    calidad_foto: { ok: true, problema: null },
    es_mia: true,
    prendas: [
      { descripcion: "camiseta blanca", categoria: "TOP", codigo: "c 1" },
      { descripcion: "chaqueta", categoria: "OUTERWEAR", codigo: "CH1" },
      { descripcion: "jean", categoria: "BOTTOM", codigo: "P9" },
      { descripcion: "otra camiseta", categoria: "TOP", codigo: "C1" },
      { descripcion: "tenis", categoria: "SHOES", codigo: null },
    ],
    colores: ["blanco"],
    silueta: "recta",
    estilo: "casual",
    por_que_funciona: "contraste",
  };
  const codes = sanitizeLook(r, inventory).prendas.map((p) => p.codigo);
  assert.deepEqual(codes, ["C1", "Ch1", null, null, null]);
});

test("sanitizeTastes: ideas con ≥ 2 prendas reales, máximo 5, resumen recortado", () => {
  const idea = (prendas: string[]) => ({ titulo: "t", prendas, por_que: "p" });
  const r = sanitizeTastes(
    {
      colores: [],
      siluetas: [],
      combinaciones: [],
      estilo: "e",
      ideas: [
        idea(["c1", "P1", "X9"]),
        idea(["C1", "X9"]),
        idea(["C12", "C12"]),
        idea(["P1", "C1"]),
        ...[
          ["P1", "Z1"],
          ["C12", "Z1"],
          ["Ch1", "P1"],
          ["Ch1", "Z1"],
          ["Z1", "P1"],
        ].map(idea),
      ],
      resumen: `  ${"a".repeat(700)} `,
    },
    inventory,
  );
  assert.deepEqual(r.ideas[0]!.prendas, ["C1", "P1"]);
  // "P1+C1" y "Z1+P1" repiten combinaciones: se descartan.
  assert.deepEqual(
    r.ideas.map((i) => i.prendas.join("+")),
    ["C1+P1", "P1+Z1", "C12+Z1", "Ch1+P1", "Ch1+Z1"],
  );
  assert.ok(r.ideas.every((i) => i.prendas.length >= 2));
  assert.equal(r.resumen.length, 600);
});

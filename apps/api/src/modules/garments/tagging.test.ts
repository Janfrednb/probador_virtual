import { test } from "node:test";
import assert from "node:assert/strict";
import { tagHashOf, tagUpdate, type TagResult } from "./tagging.ts";

const tags: TagResult = {
  calidad_foto: { ok: true, problemas: [] },
  categoria: "TOP",
  subcategoria: "Blusa de Seda",
  color_principal: { nombre: "Camel", hex: "#c19a6b" },
  colores_secundarios: ["Crudo"],
  estampado: "liso",
  fit: "relaxed",
  tela_aparente: "Seda",
  formalidad: 4,
  temporada: ["Templado"],
  notas_uso: "Oficina y reuniones.",
  detalles: "",
  marca_visible: "Zara",
  talla_visible: null,
  confianza: { categoria: 0.95, fit: 0.6, tela: 0.5 },
};

const empty = {
  primaryColor: null,
  fit: null,
  subcategory: null,
  brand: null,
  size: null,
  tagsSource: "NONE" as const,
};

test("prenda sin etiquetas: todo lo pone la IA, normalizado", () => {
  const u = tagUpdate(empty, tags, "h");
  assert.equal(u.subcategory, "blusa de seda");
  assert.equal(u.primaryColor, "camel");
  assert.equal(u.colorHex, "#C19A6B");
  assert.equal(u.fit, "RELAXED");
  assert.deepEqual(u.secondaryColors, ["crudo"]);
  assert.equal(u.fabric, "seda");
  assert.equal(u.brand, "Zara");
  assert.equal(u.tagsSource, "AI");
  assert.equal(u.tagStatus, "READY");
});

test("corregida a mano: color, fit y subcategoría del usuario se respetan; vacíos se llenan", () => {
  const u = tagUpdate(
    { ...empty, primaryColor: "vino", fit: "SLIM", tagsSource: "MANUAL" },
    tags,
    "h",
  );
  assert.equal(u.primaryColor, "vino");
  assert.equal(u.fit, "SLIM");
  assert.equal(u.subcategory, "blusa de seda");
  assert.equal(u.tagsSource, "MANUAL");
  assert.equal(u.formality, 4);
});

test("etiquetada antes por la IA: re-etiquetar sí actualiza", () => {
  const u = tagUpdate({ ...empty, primaryColor: "beige", tagsSource: "AI" }, tags, "h");
  assert.equal(u.primaryColor, "camel");
});

test("marca y talla escritas por el usuario no se tocan", () => {
  const u = tagUpdate({ ...empty, brand: "Koaj", size: "M" }, tags, "h");
  assert.equal(u.brand, "Koaj");
  assert.equal(u.size, "M");
});

test("tagHash: misma foto → mismo hash; incluye la versión del prompt", () => {
  const a = tagHashOf(new Uint8Array([1, 2, 3]));
  assert.equal(a, tagHashOf(new Uint8Array([1, 2, 3])));
  assert.notEqual(a, tagHashOf(new Uint8Array([1, 2, 4])));
  assert.match(a, /^[0-9a-f]{64}:tag-garment@\d+$/);
});

test("tagHash con varias fotos: cambia si se agrega, quita o reordena una", () => {
  const f = new Uint8Array([1]);
  const b = new Uint8Array([2]);
  const both = tagHashOf([f, b]);
  assert.equal(both, tagHashOf([f, b]));
  assert.notEqual(both, tagHashOf([b, f]));
  assert.notEqual(both, tagHashOf([f]));
  assert.equal(tagHashOf([f]), tagHashOf(f));
});

test("2.5: se pregunta si la IA difiere, duda o no ve una prenda", async () => {
  const { needsCategoryReview } = await import("./tagging.ts");
  assert.equal(needsCategoryReview("TOP", tags), false);
  assert.equal(needsCategoryReview("BOTTOM", tags), true);
  assert.equal(
    needsCategoryReview("TOP", { ...tags, confianza: { ...tags.confianza, categoria: 0.5 } }),
    true,
  );
  assert.equal(
    needsCategoryReview("TOP", {
      ...tags,
      calidad_foto: { ok: false, problemas: ["no_es_prenda"] },
    }),
    true,
  );
});

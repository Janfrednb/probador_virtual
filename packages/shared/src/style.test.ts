import { test } from "node:test";
import assert from "node:assert/strict";
import { StyleProfileUpdateSchema } from "./style.ts";

test("colores: hex normalizado a #RRGGBB en mayúscula, inválidos rechazados", () => {
  const r = StyleProfileUpdateSchema.parse({ palette: [{ nombre: " camel ", hex: "c19a6b" }] });
  assert.deepEqual(r.palette, [{ nombre: "camel", hex: "#C19A6B", uso: "" }]);
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ palette: [{ nombre: "x", hex: "#12345" }] }).success,
    false,
  );
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ palette: [{ nombre: "", hex: "#123456" }] }).success,
    false,
  );
});

test("reglas: tipo y texto obligatorios, params vacíos fuera, activa por defecto", () => {
  const r = StyleProfileUpdateSchema.parse({
    rules: [
      {
        tipo: "max_un_tono_de_familia",
        params: [
          { clave: "familia", valor: "verde" },
          { clave: "x", valor: "" },
        ],
        texto: " No dos verdes ",
      },
    ],
  });
  assert.deepEqual(r.rules, [
    {
      tipo: "max_un_tono_de_familia",
      params: [{ clave: "familia", valor: "verde" }],
      texto: "No dos verdes",
      activa: true,
    },
  ]);
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ rules: [{ tipo: "otra", texto: "" }] }).success,
    false,
  );
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ rules: [{ tipo: "inventada", texto: "x" }] }).success,
    false,
  );
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ rules: [{ texto: "sin tipo" }] }).success,
    false,
  );
  assert.equal(
    StyleProfileUpdateSchema.safeParse({
      rules: [
        { id: "r1", tipo: "otra", texto: "a" },
        { id: "r1", tipo: "otra", texto: "b" },
      ],
    }).success,
    false,
  );
});

test("prioridades: vacías fuera, máximo 3; campos desconocidos rechazados", () => {
  assert.deepEqual(StyleProfileUpdateSchema.parse({ priorities: ["a", "", "b"] }).priorities, [
    "a",
    "b",
  ]);
  assert.equal(
    StyleProfileUpdateSchema.safeParse({ priorities: ["a", "b", "c", "d"] }).success,
    false,
  );
  assert.equal(StyleProfileUpdateSchema.safeParse({ editedByUser: false }).success, false);
  assert.equal(StyleProfileUpdateSchema.safeParse({ subtone: "rosado" }).success, false);
});

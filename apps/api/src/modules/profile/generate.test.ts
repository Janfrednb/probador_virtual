import { test } from "node:test";
import assert from "node:assert/strict";
import type { StyleProfileResult } from "@pv/shared/ai";
import { bodyTalk, normalizeProfile } from "./generate.ts";

const base: StyleProfileResult = {
  calidad_fotos: [{ tipo: "BODY_FRONT", ok: true, problema: null }],
  proporciones: {
    observaciones: ["Torso un poco más largo que las piernas"],
    recomendaciones: [{ aspecto: "tiro", recomendacion: "Tiro medio-alto", por_que: "equilibra" }],
  },
  colorimetria: {
    subtono: "calido",
    contraste: "medio",
    confianza: 0.6,
    paleta: [
      { nombre: "camel", hex: "c19a6b", uso: "chaquetas" },
      { nombre: "raro", hex: "no-es-hex", uso: "" },
    ],
    evitar: [{ nombre: "neón", hex: "#E6FF00", motivo: "apaga la piel" }],
    nota_luz: "Confirmar con luz de día",
  },
  forma_cara: { forma: "ovalada", confianza: 0.7, implicaciones: ["Cuello clásico funciona"] },
  estilo_objetivo: "Minimalista cálido",
  prioridades: ["uno", "dos", "tres", "cuatro"],
  reglas: [
    {
      id: "x",
      tipo: "fit_minimo",
      params: [{ clave: "detalle", valor: "tops: regular" }],
      texto: "Tops mínimo regular",
    },
    { id: "y", tipo: "otra", params: [], texto: "  " },
  ],
  resumen_contexto: "Resumen",
  siguiente_paso: "Sube tus prendas",
};

test("normaliza a la forma editable: hex, 3 prioridades, reglas con id y activas", () => {
  const p = normalizeProfile(base);
  assert.deepEqual(
    p.palette!.map((c) => c.hex),
    ["#C19A6B"],
  );
  assert.deepEqual(p.priorities, ["uno", "dos", "tres"]);
  assert.equal(p.rules!.length, 1);
  assert.equal(p.rules![0]!.id, "r1");
  assert.equal(p.rules![0]!.activa, true);
  assert.equal(p.faceShape, "ovalada");
  assert.equal(p.subtone, "calido");
});

test("detecta lenguaje sobre el cuerpo, pero no telas con 'peso' o 'delgado'", () => {
  assert.deepEqual(bodyTalk(base), []);
  const fabric = { ...base, estilo_objetivo: "Punto delgado y algodón de buen peso" };
  assert.deepEqual(bodyTalk(fabric), []);
  const bad = {
    ...base,
    proporciones: { ...base.proporciones, observaciones: ["Conviene disimular la barriga"] },
  };
  assert.deepEqual(bodyTalk(bad), ["Conviene disimular la barriga"]);
});

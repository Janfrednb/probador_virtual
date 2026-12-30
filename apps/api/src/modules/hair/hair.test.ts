import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeHair, type HairResult } from "./hair.ts";

const base = (): HairResult => ({
  calidad_fotos: { ok: true, problema: "nada" },
  analisis: {
    forma_cara: "ovalada",
    pelo: { textura: "liso", densidad: "media", notas: "remolino en la coronilla" },
    barba: null,
  },
  cortes: [
    {
      nombre: "Crop texturizado",
      por_que: "Despeja la frente",
      instrucciones_barbero: ["Lados: degradado medio 0.5 a 2", "  ", "Arriba: 4 cm a tijera"],
      frase_para_pedirlo: "Crop con degradado medio",
      mantenimiento_semanas: 3,
    },
    {
      nombre: "Sin instrucciones",
      por_que: "x",
      instrucciones_barbero: [],
      frase_para_pedirlo: "x",
      mantenimiento_semanas: 3,
    },
    {
      nombre: "Tercero",
      por_que: "x",
      instrucciones_barbero: ["a"],
      frase_para_pedirlo: "x",
      mantenimiento_semanas: 99,
    },
  ],
  barba: null,
  peinado: { producto: "pasta mate", pasos: ["Secar", "Aplicar"], minutos: 0 },
  comparacion_antes_despues: "Mejoró",
  siguiente_paso: "Pide cita",
});

test("cortes: quita los vacíos, máximo 2, mantenimiento en rango", () => {
  const r = sanitizeHair(base(), false);
  assert.deepEqual(
    r.cortes.map((c) => c.nombre),
    ["Crop texturizado", "Tercero"],
  );
  assert.deepEqual(r.cortes[0]!.instrucciones_barbero.length, 2);
  assert.equal(r.cortes[1]!.mantenimiento_semanas, 16);
  assert.equal(r.peinado.minutos, 1);
});

test("sin análisis anterior no hay comparación; foto ok no lleva problema", () => {
  const r = sanitizeHair(base(), false);
  assert.equal(r.comparacion_antes_despues, null);
  assert.equal(r.calidad_fotos.problema, null);
  assert.equal(sanitizeHair(base(), true).comparacion_antes_despues, "Mejoró");
});

test("sin barba (p. ej. Diana) queda null; textos largos se recortan", () => {
  const b = base();
  b.cortes[0]!.instrucciones_barbero = ["x".repeat(500)];
  const r = sanitizeHair(b, false);
  assert.equal(r.barba, null);
  assert.equal(r.cortes[0]!.instrucciones_barbero[0]!.length, 160);
});

test("si no queda ningún corte válido, falla (no se guarda una tarjeta vacía)", () => {
  const b = base();
  b.cortes = [b.cortes[1]!];
  assert.throws(() => sanitizeHair(b, false));
});

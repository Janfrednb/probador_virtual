import { test } from "node:test";
import assert from "node:assert/strict";
import { MeUpdateSchema } from "./profile.ts";

test("listas: recorta, quita vacíos y repetidos sin distinguir mayúsculas", () => {
  const r = MeUpdateSchema.parse({ stylesLiked: [" Minimalista ", "minimalista", "", "Urbano"] });
  assert.deepEqual(r.stylesLiked, ["Minimalista", "Urbano"]);
});

test("tallas en mayúscula; campos desconocidos rechazados", () => {
  assert.deepEqual(MeUpdateSchema.parse({ sizes: { top: " m ", bottom: "32" } }).sizes, { top: "M", bottom: "32" });
  assert.equal(MeUpdateSchema.safeParse({ authId: "x" }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ sizes: { hat: "L" } }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ onboardedAt: "2026-01-01" }).success, false);
});

test("rangos: estatura, presupuesto, ocasiones y máximo de 20 reglas", () => {
  assert.equal(MeUpdateSchema.safeParse({ heightCm: 90 }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ heightCm: null }).success, true);
  assert.equal(MeUpdateSchema.safeParse({ monthlyBudgetCop: -1 }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ weeklyOccasions: { ESTUDIO: 8 } }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ weeklyOccasions: { FIESTA: 1 } }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ city: "  " }).success, false);
  const many = Array.from({ length: 21 }, (_, i) => `regla ${i}`);
  assert.equal(MeUpdateSchema.safeParse({ declaredRules: many }).success, false);
  assert.equal(MeUpdateSchema.safeParse({ completeOnboarding: false }).success, false);
});

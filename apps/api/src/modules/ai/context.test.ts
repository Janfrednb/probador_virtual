import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contextBlocks,
  inventoryText,
  profileText,
  stableJson,
  type InventoryInput,
  type ProfileInput,
} from "./context.ts";

const garment = (over: Partial<InventoryInput>): InventoryInput => ({
  code: "C1",
  status: "ACTIVE",
  subcategory: "camisa oxford",
  primaryColor: "beige",
  secondaryColors: [],
  pattern: "liso",
  fit: "BOXY",
  fabric: "algodón",
  formality: 3,
  seasons: ["lluvia"],
  wearCount: 12,
  lastWornAt: new Date("2026-11-30T15:00:00Z"),
  ...over,
});

const profile: ProfileInput = {
  heightCm: 165,
  sizes: { top: "S", bottom: "8", shoes: "37" },
  monthlyBudgetCop: 150000,
  city: "Medellín",
  country: "CO",
  climate: "TEMPLADO_LLUVIOSO",
  weeklyOccasions: { CLIENTES: 3, SALIDA: 1 },
  stylesLiked: ["minimalista"],
  stylesDisliked: [],
  references: [],
  preferredStores: ["Koaj", "Zara"],
  declaredRules: [],
  styleProfile: {
    targetStyle: "ejecutiva relajada",
    priorities: ["versatilidad"],
    proportions: { torso: "corto", piernas: "largas" },
    colorimetry: { subtono: "cálido", paleta: ["camel", "oliva"] },
    faceShape: null,
    rules: [
      { id: "1", tipo: "color", texto: "no dos verdes distintos", activa: true },
      { id: "2", tipo: "par", texto: "regla apagada", activa: false },
    ],
    learnedTastes: null,
    summary: null,
  },
};

test("inventario: orden por categoría y número (C2 antes que C10, P después de C)", () => {
  const text = inventoryText([
    garment({ code: "P1" }),
    garment({ code: "C10" }),
    garment({ code: "Ch1" }),
    garment({ code: "C2" }),
  ]);
  const codes = text
    .split("\n")
    .slice(3)
    .map((l) => l.split(" | ")[0]);
  assert.deepEqual(codes, ["C2", "C10", "P1", "Ch1"]);
});

test("inventario: mismo contenido en otro orden → texto idéntico byte a byte", () => {
  const a = [garment({ code: "C1" }), garment({ code: "P3", secondaryColors: ["blanco", "azul"] })];
  const b = [garment({ code: "P3", secondaryColors: ["azul", "blanco"] }), garment({ code: "C1" })];
  assert.equal(inventoryText(a), inventoryText(b));
});

test("inventario: solo activas con código; la fecha va solo como día", () => {
  const text = inventoryText([
    garment({ code: "C1" }),
    garment({ code: "C2", status: "SOLD" }),
    garment({ code: null, status: "DRAFT" }),
  ]);
  assert.match(
    text,
    /^C1 \| camisa oxford \| beige \| liso \| boxy \| algodón \| 3 \| lluvia \| 12 \| 2026-11-30 \| -$/m,
  );
  assert.doesNotMatch(text, /C2 \|/);
});

test("inventario: texto de usuario sin saltos de línea ni separadores; vacíos como -", () => {
  const text = inventoryText([
    garment({ subcategory: "blusa |\nseda", fabric: null, lastWornAt: null, seasons: [] }),
  ]);
  assert.match(text, /C1 \| blusa seda \| beige \| liso \| boxy \| - \| 3 \| - \| 12 \| nunca/);
});

test("inventario: el nombre va con el tipo y los detalles de diseño al final", () => {
  const text = inventoryText([
    garment({ name: "la de la boda", designDetails: "espalda descubierta | escote en V" }),
  ]);
  assert.match(
    text,
    /^C1 \| camisa oxford «la de la boda» \| .* \| espalda descubierta escote en V$/m,
  );
});

test("perfil: claves ordenadas, reglas apagadas fuera, sin depender del locale", () => {
  const text = profileText(profile);
  assert.match(text, /Tallas: bottom 8 · shoes 37 · top S/);
  assert.match(text, /Presupuesto mensual: 150\.000 COP/);
  assert.match(text, /- no dos verdes distintos/);
  assert.doesNotMatch(text, /regla apagada/);
  const reordered: ProfileInput = {
    ...profile,
    sizes: { shoes: "37", top: "S", bottom: "8" },
    styleProfile: {
      ...profile.styleProfile!,
      colorimetry: { paleta: ["camel", "oliva"], subtono: "cálido" },
    },
  };
  assert.equal(profileText(reordered), text);
});

test("stableJson ordena claves anidadas", () => {
  assert.equal(
    stableJson({ b: 1, a: { d: 2, c: [{ z: 1, y: 2 }] } }),
    '{"a":{"c":[{"y":2,"z":1}],"d":2},"b":1}',
  );
});

test("bloques: PERFIL e INVENTARIO, cada uno con cache_control", () => {
  const blocks = contextBlocks(profile, [garment({})]);
  assert.equal(blocks.length, 2);
  assert.ok(blocks[0]!.text.startsWith("PERFIL"));
  assert.ok(blocks[1]!.text.startsWith("INVENTARIO"));
  assert.ok(blocks.every((b) => b.cache_control?.type === "ephemeral"));
});

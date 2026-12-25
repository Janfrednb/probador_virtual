import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeCode,
  parseCode,
  parseOutfitFormula,
  outfitSignature,
  searchByCode,
} from "./codes.ts";

test("parseCode distingue Ch de C", () => {
  assert.deepEqual(parseCode("Ch3"), { category: "OUTERWEAR", prefix: "Ch", n: 3 });
  assert.deepEqual(parseCode("c14"), { category: "TOP", prefix: "C", n: 14 });
  assert.deepEqual(parseCode("v2"), { category: "DRESS", prefix: "V", n: 2 });
  assert.equal(parseCode("X1"), null);
  assert.equal(parseCode("C0"), null);
});

test("normalizeCode", () => {
  assert.equal(normalizeCode(" ch 3 "), "Ch3");
  assert.equal(normalizeCode("z4"), "Z4");
});

test("parseOutfitFormula", () => {
  assert.deepEqual(parseOutfitFormula("C14 + P4 + Z4 + A5"), {
    codes: ["C14", "P4", "Z4", "A5"],
    invalid: [],
  });
  assert.deepEqual(parseOutfitFormula("C14 + Q2").invalid, ["Q2"]);
});

test("outfitSignature es estable", () => {
  assert.equal(outfitSignature(["Z4", "C14", "P4", "C14"]), outfitSignature(["C14", "P4", "Z4"]));
});

test("searchByCode: exacto primero, luego prefijos; Ch no se confunde con C", () => {
  const items = ["C1", "C10", "C14", "Ch1", "Ch14", "P14", "Z4", null].map((code) => ({ code }));
  const codes = (q: string) => searchByCode(items, q).map((g) => g.code);
  assert.deepEqual(codes("c14"), ["C14"]);
  assert.deepEqual(codes("C 1"), ["C1", "C10", "C14"]);
  assert.deepEqual(codes("ch"), ["Ch1", "Ch14"]);
  assert.deepEqual(codes("14"), ["C14", "P14", "Ch14"]);
  assert.deepEqual(codes("x9"), []);
  assert.deepEqual(codes("  "), []);
});

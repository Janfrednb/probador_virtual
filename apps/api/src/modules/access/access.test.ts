import { test } from "node:test";
import assert from "node:assert/strict";
import { AccessSchema, codeMatches, createFailureLimiter } from "./access.ts";

test("código: igual (con espacios alrededor) sí; distinto no", () => {
  assert.equal(codeMatches(" casa-2027 ", "casa-2027"), true);
  assert.equal(codeMatches("casa-2026", "casa-2027"), false);
  assert.equal(codeMatches("", "casa-2027"), false);
});

test("tope: 10 fallos bloquean 15 min y luego se libera", () => {
  let t = 0;
  const l = createFailureLimiter(10, 15 * 60_000, () => t);
  for (let i = 0; i < 10; i++) l.fail();
  assert.equal(l.blocked(), true);
  t = 15 * 60_000 + 1;
  assert.equal(l.blocked(), false);
});

test("contraseña de al menos 8 caracteres y correo válido", () => {
  assert.equal(
    AccessSchema.safeParse({ email: "a@b.co", password: "1234567", code: "x" }).success,
    false,
  );
  assert.equal(
    AccessSchema.safeParse({ email: "nope", password: "12345678", code: "x" }).success,
    false,
  );
  assert.equal(
    AccessSchema.safeParse({ email: "a@b.co", password: "12345678", code: "x" }).success,
    true,
  );
});

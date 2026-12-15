import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStoragePath, isOwnedStoragePath, parseStoragePath, thumbPathFor } from "./storage.ts";

const ME = "a4271479-baa9-44a9-849b-089f996237c9";
const OTHER = "11111111-2222-4333-8444-555555555555";
const FILE = "0f1e2d3c-4b5a-4697-8877-665544332211";

test("buildStoragePath arma bucket/userId/uuid.ext", () => {
  assert.equal(buildStoragePath("garments", ME, FILE, "image/webp"), `garments/${ME}/${FILE}.webp`);
  assert.equal(buildStoragePath("body-photos", ME, FILE, "image/jpeg"), `body-photos/${ME}/${FILE}.jpg`);
});

test("parseStoragePath separa bucket, usuario y ruta del objeto", () => {
  assert.deepEqual(parseStoragePath(`garments/${ME}/${FILE}.png`), {
    bucket: "garments",
    userId: ME,
    objectPath: `${ME}/${FILE}.png`,
    isThumb: false,
  });
  assert.equal(parseStoragePath(`garments/${ME}/${FILE}_t.webp`)?.isThumb, true);
});

test("parseStoragePath rechaza formas raras", () => {
  for (const bad of [
    `otro-bucket/${ME}/${FILE}.webp`,
    `garments/${ME}/../${OTHER}/${FILE}.webp`,
    `garments/${ME}/${FILE}.gif`,
    `garments/${ME}/sub/${FILE}.webp`,
    `/garments/${ME}/${FILE}.webp`,
    `garments/${ME}/${FILE}.webp?x=1`,
    `garments/${ME.toUpperCase()}/${FILE}.webp`,
    `garments/${ME}/${FILE}_t.jpg`,
    `garments/${ME}/${FILE}_t_t.webp`,
    "",
  ]) {
    assert.equal(parseStoragePath(bad), null, bad);
  }
});

test("isOwnedStoragePath: solo rutas propias y del bucket indicado", () => {
  const mine = `garments/${ME}/${FILE}.webp`;
  assert.equal(isOwnedStoragePath(mine, ME), true);
  assert.equal(isOwnedStoragePath(mine, ME, "garments"), true);
  assert.equal(isOwnedStoragePath(mine, ME, "body-photos"), false);
  assert.equal(isOwnedStoragePath(mine, OTHER), false);
  assert.equal(isOwnedStoragePath(`garments/${OTHER}/${FILE}.webp`, ME), false);
});

test("thumbPathFor deriva la miniatura y rechaza miniaturas", () => {
  assert.equal(thumbPathFor(`garments/${ME}/${FILE}.jpg`), `garments/${ME}/${FILE}_t.webp`);
  assert.equal(thumbPathFor(`garments/${ME}/${FILE}.webp`), `garments/${ME}/${FILE}_t.webp`);
  assert.throws(() => thumbPathFor(`garments/${ME}/${FILE}_t.webp`));
  assert.throws(() => thumbPathFor("nada"));
});

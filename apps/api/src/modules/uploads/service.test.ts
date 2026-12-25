import { test } from "node:test";
import assert from "node:assert/strict";
import { ZodError } from "zod";
import { isOwnedStoragePath } from "@pv/shared";
import type { StorageClient } from "../../lib/storage.ts";
import { createUploadTargets } from "./service.ts";

const ME = "a4271479-baa9-44a9-849b-089f996237c9";

function fakeStorage() {
  const signed: string[] = [];
  const storage: StorageClient = {
    async createSignedUpload(storagePath) {
      signed.push(storagePath);
      return {
        signedUploadUrl: `https://x.supabase.co/storage/v1/object/upload/sign/${storagePath}?token=t`,
        token: "t",
      };
    },
    async createSignedReadUrl() {
      throw new Error("no usado");
    },
    async createSignedReadUrls() {
      throw new Error("no usado");
    },
    async download() {
      throw new Error("no usado");
    },
    async objectExists() {
      throw new Error("no usado");
    },
    async deleteObjects() {
      throw new Error("no usado");
    },
    async listUserObjects() {
      throw new Error("no usado");
    },
  };
  return { storage, signed };
}

test("firma una ruta propia por defecto", async () => {
  const { storage, signed } = fakeStorage();
  const [u, ...rest] = await createUploadTargets(storage, ME, {
    bucket: "garments",
    contentType: "image/webp",
  });
  assert.equal(rest.length, 0);
  assert.ok(u);
  assert.ok(isOwnedStoragePath(u.storagePath, ME, "garments"), u.storagePath);
  assert.equal(u.objectPath, u.storagePath.replace(/^garments\//, ""));
  assert.deepEqual(signed, [u.storagePath]);
});

test("un lote de 20 da 20 rutas distintas, todas del usuario", async () => {
  const { storage } = fakeStorage();
  const ups = await createUploadTargets(storage, ME, {
    bucket: "garments",
    contentType: "image/jpeg",
    count: 20,
  });
  assert.equal(ups.length, 20);
  assert.equal(new Set(ups.map((u) => u.storagePath)).size, 20);
  assert.ok(
    ups.every((u) => isOwnedStoragePath(u.storagePath, ME) && u.storagePath.endsWith(".jpg")),
  );
});

test("rechaza bucket no permitido, tipo no permitido, lotes fuera de rango y rutas del cliente", async () => {
  const { storage, signed } = fakeStorage();
  for (const bad of [
    { bucket: "tryon", contentType: "image/webp" },
    { bucket: "../garments", contentType: "image/webp" },
    { bucket: "garments", contentType: "image/gif" },
    { bucket: "garments", contentType: "image/webp", count: 0 },
    { bucket: "garments", contentType: "image/webp", count: 21 },
    null,
  ]) {
    await assert.rejects(createUploadTargets(storage, ME, bad), ZodError, JSON.stringify(bad));
  }
  // Un campo `path` enviado por el cliente se ignora: la ruta siempre la genera el servidor.
  const [u] = await createUploadTargets(storage, ME, {
    bucket: "garments",
    contentType: "image/webp",
    path: "garments/11111111-2222-4333-8444-555555555555/x.webp",
  });
  assert.ok(u && isOwnedStoragePath(u.storagePath, ME));
  assert.equal(signed.length, 1);
});

test("withThumbnails firma también la miniatura _t.webp de cada foto", async () => {
  const { storage, signed } = fakeStorage();
  const ups = await createUploadTargets(storage, ME, {
    bucket: "garments",
    contentType: "image/jpeg",
    count: 2,
    withThumbnails: true,
  });
  for (const u of ups) {
    assert.equal(u.thumb?.storagePath, u.storagePath.replace(/\.jpg$/, "_t.webp"));
    assert.equal(u.thumb?.objectPath, u.thumb?.storagePath.replace(/^garments\//, ""));
  }
  assert.equal(signed.length, 4);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configuredProvider,
  fashnProvider,
  imageBytes,
  planSteps,
  TryOnProviderError,
} from "./provider.ts";

test("orden de vestido: abajo, arriba y la chaqueta encima; zapatos fuera", () => {
  const steps = planSteps([
    { id: "z", category: "SHOES" },
    { id: "ch", category: "OUTERWEAR" },
    { id: "c", category: "TOP" },
    { id: "p", category: "BOTTOM" },
    { id: "a", category: "ACCESSORY" },
  ]);
  assert.deepEqual(steps, [
    { garmentId: "p", category: "bottoms" },
    { garmentId: "c", category: "tops" },
    { garmentId: "ch", category: "tops" },
  ]);
});

test("orden de vestido: un vestido va entero", () => {
  assert.deepEqual(
    planSteps([
      { id: "v", category: "DRESS" },
      { id: "z", category: "SHOES" },
    ]),
    [{ garmentId: "v", category: "one-pieces" }],
  );
  assert.deepEqual(planSteps([{ id: "z", category: "SHOES" }]), []);
});

test("FASHN: manda las dos imágenes y la categoría; lee la imagen devuelta", async () => {
  let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null =
    null;
  const fake = (async (url: string, init: RequestInit) => {
    sent = {
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string),
    };
    return new Response(JSON.stringify({ images: [{ url: "data:image/jpeg;base64,/9j/AA==" }] }));
  }) as unknown as typeof fetch;
  const p = fashnProvider("llave-de-prueba", fake);
  const out = await p.render("https://a/cuerpo.jpg", "https://a/camisa.png", "tops");
  assert.equal(out, "data:image/jpeg;base64,/9j/AA==");
  assert.equal(sent!.url, "https://fal.run/fal-ai/fashn/tryon/v1.6");
  assert.equal(sent!.headers.Authorization, "Key llave-de-prueba");
  assert.equal(sent!.body.model_image, "https://a/cuerpo.jpg");
  assert.equal(sent!.body.garment_image, "https://a/camisa.png");
  assert.equal(sent!.body.category, "tops");
  assert.equal(sent!.body.sync_mode, true);
});

test("FASHN: 4xx no se reintenta; 5xx sí", async () => {
  const status = (s: number) =>
    (async () => new Response("mal", { status: s })) as unknown as typeof fetch;
  await assert.rejects(
    fashnProvider("k", status(422)).render("a", "b", "tops"),
    (e: unknown) => e instanceof TryOnProviderError && e.permanent,
  );
  await assert.rejects(
    fashnProvider("k", status(503)).render("a", "b", "tops"),
    (e: unknown) => e instanceof TryOnProviderError && !e.permanent,
  );
});

test("resultado: data URI a bytes; nada que no sea https", async () => {
  const { bytes, contentType } = await imageBytes("data:image/png;base64,iVBORw==");
  assert.equal(contentType, "image/png");
  assert.deepEqual([...bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  await assert.rejects(imageBytes("http://127.0.0.1/x.jpg"));
});

test("proveedor de prueba: nunca en producción", () => {
  assert.equal(configuredProvider({ TRYON_PROVIDER: "fake", NODE_ENV: "production" }), null);
  assert.equal(configuredProvider({ TRYON_PROVIDER: "fake" })?.name, "prueba");
  assert.equal(configuredProvider({}), null);
  assert.equal(configuredProvider({ FAL_KEY: "k", TRYON_PROVIDER: "off" }), null);
  assert.equal(configuredProvider({ FAL_KEY: "k" })?.name, "fashn-v1.6");
});

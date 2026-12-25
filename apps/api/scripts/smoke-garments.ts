/**
 * Prueba de humo del alta de prendas (1.10) contra Supabase real (levanta la API en este proceso).
 * Usa un usuario temporal que crea y borra al final (filas, fotos y cuenta): no toca tu clóset.
 *
 *   corepack pnpm --filter @pv/api smoke:garments
 */
import { PrismaClient } from "@prisma/client";
import type { AddressInfo } from "node:net";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { confirmCreated } from "./lib/confirm.ts";
import { giveConsent } from "./lib/consent.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

// Sin cola de etiquetado: la base es compartida y el worker de Render tomaría estas prendas.
process.env.TAG_ON_CREATE = "off";

// API en este mismo proceso (no hace falta pnpm dev); SMOKE_API_URL para probar otra.
const server = process.env.SMOKE_API_URL ? undefined : createApp(loadEnv()).listen(0);
if (server) await new Promise((r) => server.once("listening", r));
const API =
  process.env.SMOKE_API_URL ?? `http://localhost:${(server!.address() as AddressInfo).port}`;
const cfg = adminConfigFromEnv();
const prisma = new PrismaClient();
const email = `pv-smoke-${Date.now()}@example.com`;

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

type Result =
  | { ok: true; created: boolean; garment: { id: string; code: string | null; status: string } }
  | { ok: false; error: { code: string } };

const authUser = (await expectOk(
  await adminFetch(cfg, "/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  }),
  "crear usuario temporal",
)) as { id: string };

let userId: string | undefined;
try {
  const link = (await expectOk(
    await adminFetch(cfg, "/auth/v1/admin/generate_link", {
      method: "POST",
      body: JSON.stringify({ type: "magiclink", email }),
    }),
    "generar enlace",
  )) as { hashed_token?: string; properties?: { hashed_token?: string } };
  const { access_token: jwt } = (await expectOk(
    await adminFetch(cfg, "/auth/v1/verify", {
      method: "POST",
      body: JSON.stringify({
        type: "magiclink",
        token_hash: link.hashed_token ?? link.properties?.hashed_token,
      }),
    }),
    "verificar enlace",
  )) as { access_token: string };
  await giveConsent(API, jwt);

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  userId = ((await call("GET", "/v1/me")).json as { id: string }).id;

  // 20 URLs; se suben 19 y una "falla" (no se sube) para simular un corte de red.
  const { json } = await call("POST", "/v1/uploads", {
    bucket: "garments",
    contentType: "image/png",
    count: 20,
  });
  const uploads = json.uploads as { storagePath: string; signedUploadUrl: string }[];
  await Promise.all(
    uploads.slice(0, 19).map(async (u) => {
      const r = await fetch(u.signedUploadUrl, {
        method: "PUT",
        body: TINY_PNG,
        headers: { "Content-Type": "image/png" },
      });
      if (!r.ok) throw new Error(`subida falló: ${r.status}`);
    }),
  );

  const items = uploads.map((u) => ({ photoPath: u.storagePath, category: "TOP" }));
  const first = await call("POST", "/v1/garments", { items });
  const results = first.json.results as Result[];
  check(
    results.every((r) => !r.ok || (r.garment.code === null && r.garment.status === "DRAFT")),
    "2.5: las prendas nacen DRAFT y sin código hasta que se confirma la categoría",
  );
  const okCodes = (await confirmCreated(call, results)).map((r) => r.code ?? "");
  check(first.status === 201, `POST /v1/garments con 20 → ${first.status}`);
  check(okCodes.length === 19, `19 prendas creadas (${okCodes.length})`);
  const last = results[19];
  check(
    !!last && !last.ok && last.error.code === "not_uploaded",
    "la foto que no subió da error sin bloquear las demás",
  );
  check(
    okCodes.join(",") === Array.from({ length: 19 }, (_, i) => `C${i + 1}`).join(","),
    `códigos en orden: ${okCodes[0]}…${okCodes.at(-1)}`,
  );

  // Reintento: no duplica.
  const again = await call("POST", "/v1/garments", { items: items.slice(0, 19) });
  const againRes = again.json.results as Result[];
  check(
    againRes.every((r, i) => r.ok && !r.created && r.garment.code === okCodes[i]),
    "reintentar el mismo lote devuelve las mismas prendas sin duplicar",
  );

  // Ahora sube la que faltaba y reintenta solo esa.
  const missing = uploads[19]!;
  await fetch(missing.signedUploadUrl, {
    method: "PUT",
    body: TINY_PNG,
    headers: { "Content-Type": "image/png" },
  });
  const retry = await call("POST", "/v1/garments", { items: [items[19]] });
  const r20 = (retry.json.results as Result[])[0];
  const [c20] = await confirmCreated(call, retry.json.results);
  check(!!r20 && r20.ok && r20.created && c20?.code === "C20", "reintento de la fallida crea C20");

  // Ruta de otro usuario.
  const foreign = await call("POST", "/v1/garments", {
    items: [
      {
        photoPath:
          "garments/11111111-2222-4333-8444-555555555555/0f1e2d3c-4b5a-4697-8877-665544332211.webp",
        category: "TOP",
      },
    ],
  });
  const fr = (foreign.json.results as Result[])[0];
  check(!!fr && !fr.ok && fr.error.code === "invalid_path", "ruta de otro usuario rechazada");

  // Concurrencia (criterio de 1.11): dos lotes simultáneos de pantalones no repiten código.
  const up2 = (
    await call("POST", "/v1/uploads", { bucket: "garments", contentType: "image/png", count: 10 })
  ).json.uploads as { storagePath: string; signedUploadUrl: string }[];
  await Promise.all(
    up2.map((u) =>
      fetch(u.signedUploadUrl, {
        method: "PUT",
        body: TINY_PNG,
        headers: { "Content-Type": "image/png" },
      }),
    ),
  );
  const batch = (us: typeof up2) =>
    call("POST", "/v1/garments", {
      items: us.map((u) => ({ photoPath: u.storagePath, category: "BOTTOM" })),
    });
  const [a, b] = await Promise.all([batch(up2.slice(0, 5)), batch(up2.slice(5))]);
  // Los códigos se reservan al confirmar: dos confirmaciones simultáneas no deben chocar.
  const [ca, cb] = await Promise.all([
    confirmCreated(call, a.json.results),
    confirmCreated(call, b.json.results),
  ]);
  const pCodes = [...ca, ...cb].flatMap((r) => (r.code ? [r.code] : []));
  check(
    pCodes.length === 10 && new Set(pCodes).size === 10,
    `2 lotes simultáneos → 10 códigos distintos (${[...pCodes].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))).join(" ")})`,
  );

  // Código importado.
  const up3 = (
    await call("POST", "/v1/uploads", { bucket: "garments", contentType: "image/png", count: 2 })
  ).json.uploads as { storagePath: string; signedUploadUrl: string }[];
  await Promise.all(
    up3.map((u) =>
      fetch(u.signedUploadUrl, {
        method: "PUT",
        body: TINY_PNG,
        headers: { "Content-Type": "image/png" },
      }),
    ),
  );
  const imp = await call("POST", "/v1/garments", {
    items: [
      { photoPath: up3[0]!.storagePath, category: "SHOES", code: "z14" },
      { photoPath: up3[1]!.storagePath, category: "SHOES" },
    ],
  });
  const impRes = imp.json.results as Result[];
  // La importada (Z14) nace ACTIVE con su código; la otra se confirma.
  const confirmed = await confirmCreated(call, impRes.slice(1));
  const impCodes = [impRes[0]!.ok ? impRes[0]!.garment.code : "error", confirmed[0]?.code];
  check(
    impCodes.join(",") === "Z14,Z15",
    `importar Z14 deja el siguiente en Z15 (${impCodes.join(", ")})`,
  );

  // Listado
  const list = await call("GET", "/v1/garments");
  const garments = list.json.garments as { code: string; photoUrl: string | null }[];
  check(garments.length === 32, `GET /v1/garments → ${garments.length} prendas (esperado 32)`);
  const firstUrl = garments.find((g) => g.photoUrl)?.photoUrl;
  const img = firstUrl ? await fetch(firstUrl) : undefined;
  check(
    !!img?.ok && garments.every((g) => g.photoUrl),
    "todas traen URL firmada y la foto se puede ver",
  );
} finally {
  // Limpieza: fotos, filas (en cascada) y cuenta.
  if (userId) {
    const list = (await expectOk(
      await adminFetch(cfg, "/storage/v1/object/list/garments", {
        method: "POST",
        body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
      }),
      "listar fotos",
    )) as { name: string }[];
    if (list.length) {
      await adminFetch(cfg, "/storage/v1/object/garments", {
        method: "DELETE",
        body: JSON.stringify({ prefixes: list.map((o) => `${userId}/${o.name}`) }),
      });
    }
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
  console.log("(usuario temporal y sus fotos borrados)");
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
server?.close();
process.exit(failures ? 1 : 0);

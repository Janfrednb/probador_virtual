/**
 * Prueba de humo de POST /v1/uploads contra Supabase real (levanta la API en este proceso).
 * Usa un usuario temporal (enlace mágico generado por la API admin, sin correo),
 * sube, comprueba los criterios de la tarea 1.5 y borra el usuario y lo que subió.
 *
 *   corepack pnpm --filter @pv/api smoke:uploads
 */
import { isOwnedStoragePath, parseStoragePath } from "@pv/shared";
import type { AddressInfo } from "node:net";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { PrismaClient } from "@prisma/client";
import { giveConsent } from "./lib/consent.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

// API en este mismo proceso (no hace falta pnpm dev); SMOKE_API_URL para probar otra.
const server = process.env.SMOKE_API_URL ? undefined : createApp(loadEnv()).listen(0);
if (server) await new Promise((r) => server.once("listening", r));
const API =
  process.env.SMOKE_API_URL ?? `http://localhost:${(server!.address() as AddressInfo).port}`;
const cfg = adminConfigFromEnv();
const email = `pv-smoke-${Date.now()}@example.com`;
const prisma = new PrismaClient();
const authUser = (await expectOk(
  await adminFetch(cfg, "/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  }),
  "crear usuario temporal",
)) as { id: string };

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

async function sessionToken(): Promise<string> {
  const link = (await expectOk(
    await adminFetch(cfg, "/auth/v1/admin/generate_link", {
      method: "POST",
      body: JSON.stringify({ type: "magiclink", email }),
    }),
    "generar enlace",
  )) as { hashed_token?: string; properties?: { hashed_token?: string } };
  const token_hash = link.hashed_token ?? link.properties?.hashed_token;
  const session = (await expectOk(
    await adminFetch(cfg, "/auth/v1/verify", {
      method: "POST",
      body: JSON.stringify({ type: "magiclink", token_hash }),
    }),
    "verificar enlace",
  )) as { access_token: string };
  return session.access_token;
}

const jwt = await sessionToken();
const me = (await (
  await fetch(`${API}/v1/me`, { headers: { Authorization: `Bearer ${jwt}` } })
).json()) as { id: string };

const toCleanup: string[] = [];
try {
  // Sin consentimiento no se puede subir nada (1.14)
  const noConsent = await fetch(`${API}/v1/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ bucket: "garments", contentType: "image/png" }),
  });
  check(noConsent.status === 403, `sin consentimiento → ${noConsent.status} (esperado 403)`);
  await giveConsent(API, jwt);

  // Sin sesión
  const noAuth = await fetch(`${API}/v1/uploads`, { method: "POST" });
  check(noAuth.status === 401, `sin token → ${noAuth.status} (esperado 401)`);

  // Firmar 2, intentando colar una ruta ajena
  const res = await fetch(`${API}/v1/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket: "garments",
      contentType: "image/png",
      count: 2,
      path: "garments/11111111-2222-4333-8444-555555555555/x.png",
    }),
  });
  check(res.status === 201, `POST /v1/uploads → ${res.status} (esperado 201)`);
  const { uploads } = (await res.json()) as {
    uploads: { storagePath: string; signedUploadUrl: string }[];
  };
  toCleanup.push(...uploads.map((u) => u.storagePath));
  check(
    uploads.length === 2 &&
      uploads.every((u) => isOwnedStoragePath(u.storagePath, me.id, "garments")),
    "las 2 rutas son del usuario autenticado (la ruta ajena enviada se ignora)",
  );

  const [a, b] = uploads;
  if (!a || !b) throw new Error("faltan URLs");

  // La URL expira: el token es un JWT con vencimiento de 2 h
  const claims = JSON.parse(
    Buffer.from(
      new URL(a.signedUploadUrl).searchParams.get("token")!.split(".")[1]!,
      "base64url",
    ).toString(),
  ) as { exp?: number; iat?: number };
  const ttl = claims.exp && claims.iat ? claims.exp - claims.iat : NaN;
  check(ttl > 0 && ttl <= 2 * 3600, `la URL vence en ${Math.round(ttl / 60)} min`);

  // Subir con la URL firmada (sin ninguna otra credencial)
  const put = await fetch(a.signedUploadUrl, {
    method: "PUT",
    body: TINY_PNG,
    headers: { "Content-Type": "image/png" },
  });
  check(put.ok, `subir con la URL firmada → ${put.status}`);

  // La misma URL no sirve para sobrescribir
  const again = await fetch(a.signedUploadUrl, {
    method: "PUT",
    body: TINY_PNG,
    headers: { "Content-Type": "image/png" },
  });
  check(!again.ok, `segunda subida a la misma URL rechazada → ${again.status}`);

  // El token de A no sirve para otra ruta
  const tokenA = new URL(a.signedUploadUrl).searchParams.get("token");
  const pB = parseStoragePath(b.storagePath)!;
  const otherPath = await fetch(
    `${cfg.url}/storage/v1/object/upload/sign/${pB.bucket}/${pB.objectPath}?token=${tokenA}`,
    {
      method: "PUT",
      body: TINY_PNG,
      headers: { "Content-Type": "image/png" },
    },
  );
  check(!otherPath.ok, `token de una ruta usado en otra → ${otherPath.status} (rechazado)`);

  // Token alterado
  const tampered = new URL(b.signedUploadUrl);
  tampered.searchParams.set("token", `${tampered.searchParams.get("token")}x`);
  const bad = await fetch(tampered, {
    method: "PUT",
    body: TINY_PNG,
    headers: { "Content-Type": "image/png" },
  });
  check(!bad.ok, `token alterado → ${bad.status} (rechazado)`);

  // El objeto existe y no se lee sin firma
  const pA = parseStoragePath(a.storagePath)!;
  const unsigned = await fetch(`${cfg.url}/storage/v1/object/public/${pA.bucket}/${pA.objectPath}`);
  check(!unsigned.ok, `leer sin firma → ${unsigned.status} (rechazado)`);
  const info = await adminFetch(cfg, `/storage/v1/object/info/${pA.bucket}/${pA.objectPath}`);
  check(info.ok, `el objeto quedó guardado en ${pA.bucket}/${pA.userId.slice(0, 8)}…`);

  // Validación
  const tryon = await fetch(`${API}/v1/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ bucket: "tryon", contentType: "image/png" }),
  });
  check(tryon.status === 400, `bucket no permitido → ${tryon.status} (esperado 400)`);
} finally {
  const byBucket = new Map<string, string[]>();
  for (const p of toCleanup.map((s) => parseStoragePath(s)!)) {
    byBucket.set(p.bucket, [...(byBucket.get(p.bucket) ?? []), p.objectPath]);
  }
  for (const [bucket, prefixes] of byBucket) {
    await adminFetch(cfg, `/storage/v1/object/${bucket}`, {
      method: "DELETE",
      body: JSON.stringify({ prefixes }),
    });
  }
  await prisma.user.deleteMany({ where: { authId: authUser.id } });
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
server?.close();
process.exit(failures ? 1 : 0);

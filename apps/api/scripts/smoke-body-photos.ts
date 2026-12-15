/**
 * Prueba de humo de las fotos de cuerpo y cara (1.8) contra Supabase real.
 * Levanta la API en este proceso y usa un usuario temporal que borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:body-photos
 */
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { parseStoragePath } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { giveConsent } from "./lib/consent.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

const cfg = adminConfigFromEnv();
const prisma = new PrismaClient();
const email = `pv-smoke-${Date.now()}@example.com`;
const server = createApp(loadEnv()).listen(0);
await new Promise((r) => server.once("listening", r));
const API = `http://localhost:${(server.address() as AddressInfo).port}`;

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}
const exists = async (storagePath: string) => {
  const p = parseStoragePath(storagePath)!;
  return (await adminFetch(cfg, `/storage/v1/object/info/${p.bucket}/${p.objectPath}`)).ok;
};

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
    const text = await res.text();
    return {
      status: res.status,
      json: (text ? JSON.parse(text) : null) as Record<string, unknown>,
    };
  };
  userId = ((await call("GET", "/v1/me")).json as { id: string }).id;

  /** Sube una foto al bucket indicado y devuelve su ruta. */
  const upload = async (bucket = "body-photos") => {
    const { json } = await call("POST", "/v1/uploads", { bucket, contentType: "image/png" });
    const [u] = json.uploads as { storagePath: string; signedUploadUrl: string }[];
    await fetch(u!.signedUploadUrl, {
      method: "PUT",
      body: TINY_PNG,
      headers: { "Content-Type": "image/png" },
    });
    return u!.storagePath;
  };
  type Photo = { id: string; type: string; isPrimary: boolean; url: string | null };
  const list = async () => (await call("GET", "/v1/body-photos")).json.photos as Photo[];

  check((await list()).length === 0, "usuario nuevo: 0 fotos");

  // Los 4 tipos
  const paths: Record<string, string> = {};
  for (const type of ["BODY_FRONT", "BODY_SIDE", "FACE_FRONT", "FACE_PROFILE"]) {
    paths[type] = await upload();
    const r = await call("POST", "/v1/body-photos", { type, storagePath: paths[type] });
    if (r.status !== 201) console.log("   ", type, r.status, JSON.stringify(r.json));
  }
  let photos = await list();
  check(
    photos.length === 4 && new Set(photos.map((p) => p.type)).size === 4,
    "4 tipos de foto guardados",
  );
  check(
    photos
      .filter((p) => p.isPrimary)
      .map((p) => p.type)
      .join() === "BODY_FRONT",
    "la de cuerpo de frente queda como principal",
  );
  const img = await fetch(photos[0]!.url!);
  check(img.ok, "la URL firmada abre la foto");
  const token = new URL(photos[0]!.url!).searchParams.get("token")!;
  const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
    exp: number;
    iat: number;
  };
  check(
    claims.exp - claims.iat === 600,
    `la URL de lectura vence en ${(claims.exp - claims.iat) / 60} min`,
  );

  // Reemplazar
  const oldFront = paths.BODY_FRONT!;
  const newFront = await upload();
  const rep = await call("POST", "/v1/body-photos", { type: "BODY_FRONT", storagePath: newFront });
  photos = await list();
  check(
    rep.status === 201 && rep.json.replaced === true,
    "reemplazar la de frente responde replaced: true",
  );
  check(
    photos.length === 4 && photos.filter((p) => p.type === "BODY_FRONT").length === 1,
    "sigue habiendo una sola de cada tipo",
  );
  check(
    !(await exists(oldFront)) && (await exists(newFront)),
    "el archivo anterior se borró de Storage y el nuevo está",
  );
  const again = await call("POST", "/v1/body-photos", {
    type: "BODY_FRONT",
    storagePath: newFront,
  });
  check(
    again.status === 201 && again.json.replaced === false && (await list()).length === 4,
    "repetir la misma foto no duplica ni borra",
  );

  // Borrar
  const side = photos.find((p) => p.type === "BODY_SIDE")!;
  const del = await call("DELETE", `/v1/body-photos/${side.id}`);
  check(del.status === 204 && (await list()).length === 3, `borrar → ${del.status} y quedan 3`);
  check(!(await exists(paths.BODY_SIDE!)), "el archivo borrado ya no está en Storage");
  check(
    (await call("DELETE", `/v1/body-photos/${side.id}`)).status === 404,
    "borrar de nuevo → 404",
  );

  // Validación y propiedad
  const garmentPath = await upload("garments");
  const bad = await Promise.all([
    call("POST", "/v1/body-photos", { type: "BODY_SIDE", storagePath: garmentPath }),
    call("POST", "/v1/body-photos", {
      type: "BODY_SIDE",
      storagePath:
        "body-photos/11111111-2222-4333-8444-555555555555/0f1e2d3c-4b5a-4697-8877-665544332211.png",
    }),
    call("POST", "/v1/body-photos", { type: "PIES", storagePath: paths.BODY_SIDE }),
    call("POST", "/v1/body-photos", {
      type: "BODY_SIDE",
      storagePath: newFront.replace(/\.png$/, "_t.webp"),
    }),
  ]);
  check(
    bad.every((b) => b.status === 400),
    `foto de prendas, de otro usuario, tipo inválido o miniatura → ${bad.map((b) => b.status).join(", ")}`,
  );
  const notUploaded = (
    await call("POST", "/v1/uploads", { bucket: "body-photos", contentType: "image/png" })
  ).json.uploads as { storagePath: string }[];
  const nu = await call("POST", "/v1/body-photos", {
    type: "BODY_SIDE",
    storagePath: notUploaded[0]!.storagePath,
  });
  check(nu.status === 400, `foto sin subir → ${nu.status}`);
  const other = await prisma.bodyPhoto.findFirst({
    where: { userId: { not: userId } },
    select: { id: true },
  });
  const foreignDel = await call(
    "DELETE",
    `/v1/body-photos/${other?.id ?? "00000000-0000-4000-8000-000000000000"}`,
  );
  check(foreignDel.status === 404, `borrar una foto ajena → ${foreignDel.status}`);
} finally {
  if (userId) {
    for (const bucket of ["body-photos", "garments"]) {
      const objs = (await expectOk(
        await adminFetch(cfg, `/storage/v1/object/list/${bucket}`, {
          method: "POST",
          body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
        }),
        "listar",
      )) as { name: string }[];
      if (objs.length) {
        await adminFetch(cfg, `/storage/v1/object/${bucket}`, {
          method: "DELETE",
          body: JSON.stringify({ prefixes: objs.map((o) => `${userId}/${o.name}`) }),
        });
      }
    }
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
  server.close();
  console.log("(usuario temporal y sus fotos borrados)");
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

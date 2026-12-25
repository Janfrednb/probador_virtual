/**
 * Prueba de humo de los estados de prenda (1.13) contra Supabase real.
 * Levanta la API en este proceso y usa un usuario temporal que borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:status
 */
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { giveConsent } from "./lib/consent.ts";
import { confirmCreated } from "./lib/confirm.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

// Sin cola de etiquetado: la base es compartida y el worker de Render tomaría estas prendas.
process.env.TAG_ON_CREATE = "off";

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
  type G = { id: string; code: string; status: string; statusChangedAt: string | null };
  const list = async (archived = false) =>
    (await call("GET", `/v1/garments${archived ? "?archived=1" : ""}`)).json.garments as G[];
  userId = ((await call("GET", "/v1/me")).json as { id: string }).id;

  // Dos camisas: C1 y C2
  const ups = (
    await call("POST", "/v1/uploads", { bucket: "garments", contentType: "image/png", count: 2 })
  ).json.uploads as {
    storagePath: string;
    signedUploadUrl: string;
  }[];
  await Promise.all(
    ups.map((u) =>
      fetch(u.signedUploadUrl, {
        method: "PUT",
        body: TINY_PNG,
        headers: { "Content-Type": "image/png" },
      }),
    ),
  );
  await confirmCreated(
    call,
    (
      await call("POST", "/v1/garments", {
        items: ups.map((u) => ({ photoPath: u.storagePath, category: "TOP" })),
      })
    ).json.results,
  );
  const [c1, c2] = await list();
  const setStatus = (id: string, status: string) =>
    call("POST", `/v1/garments/${id}/status`, { status });
  const initialChange = c1!.statusChangedAt;

  // Para arreglar: registra la fecha y sigue en el inventario
  const fix = (await setStatus(c1!.id, "TO_FIX")).json as G;
  check(
    fix.status === "TO_FIX" && !!fix.statusChangedAt && fix.statusChangedAt !== initialChange,
    "cambiar a 'para arreglar' registra statusChangedAt",
  );
  check(
    (await list()).some((g) => g.id === c1!.id),
    "'para arreglar' sigue en el inventario activo",
  );

  // Mismo estado: no toca la fecha
  await new Promise((r) => setTimeout(r, 20));
  const same = (await setStatus(c1!.id, "TO_FIX")).json as G;
  check(same.statusChangedAt === fix.statusChangedAt, "repetir el mismo estado no cambia la fecha");

  // Para vender y luego vendida
  await setStatus(c1!.id, "TO_SELL");
  const sold = (await setStatus(c1!.id, "SOLD")).json as G;
  const active = await list();
  const archived = await list(true);
  check(
    sold.status === "SOLD" && !active.some((g) => g.id === c1!.id),
    "vendida sale del inventario activo",
  );
  check(
    archived.length === 1 && archived[0]!.id === c1!.id && archived[0]!.code === "C1",
    "y aparece en vendidas y regaladas con su código",
  );
  check(
    !!(await prisma.garment.findUnique({ where: { id: c1!.id } })),
    "la prenda vendida no se borra de la base",
  );
  const detail = await call("GET", `/v1/garments/${c1!.id}`);
  check(
    detail.status === 200 && detail.json.status === "SOLD",
    "el detalle de una vendida sigue disponible",
  );

  // Regalada
  await setStatus(c2!.id, "GIVEN");
  check(
    (await list()).length === 0 && (await list(true)).length === 2,
    "regalada también sale del inventario",
  );

  // Un código vendido no se reutiliza
  const up3 = (await call("POST", "/v1/uploads", { bucket: "garments", contentType: "image/png" }))
    .json.uploads as {
    storagePath: string;
    signedUploadUrl: string;
  }[];
  await fetch(up3[0]!.signedUploadUrl, {
    method: "PUT",
    body: TINY_PNG,
    headers: { "Content-Type": "image/png" },
  });
  const c3 = await confirmCreated(
    call,
    (
      await call("POST", "/v1/garments", {
        items: [{ photoPath: up3[0]!.storagePath, category: "TOP" }],
      })
    ).json.results,
  );
  check(c3[0]?.code === "C3", `la siguiente camisa es ${c3[0]?.code}, no reutiliza C1 ni C2`);

  // Vuelve a activa
  const back = (await setStatus(c1!.id, "ACTIVE")).json as G;
  check(
    back.status === "ACTIVE" && (await list()).some((g) => g.id === c1!.id),
    "se puede deshacer: vendida → activa vuelve al inventario",
  );

  // Validación
  const bad = await Promise.all([
    setStatus(c1!.id, "DRAFT"),
    setStatus(c1!.id, "PERDIDA"),
    call("POST", `/v1/garments/${c1!.id}/status`, { status: "ACTIVE", extra: 1 }),
    call("PATCH", `/v1/garments/${c1!.id}`, { status: "SOLD" }),
  ]);
  check(
    bad.every((b) => b.status === 400),
    `DRAFT, estado inventado, campos extra o estado por PATCH → ${bad.map((b) => b.status).join(", ")}`,
  );
  const other = await prisma.garment.findFirst({
    where: { userId: { not: userId } },
    select: { id: true, status: true, statusChangedAt: true },
  });
  const foreign = await setStatus(other?.id ?? "00000000-0000-4000-8000-000000000000", "SOLD");
  check(foreign.status === 404, `cambiar el estado de una prenda ajena → ${foreign.status}`);
  if (other) {
    const after = await prisma.garment.findUnique({
      where: { id: other.id },
      select: { status: true, statusChangedAt: true },
    });
    check(
      after?.status === other.status &&
        after?.statusChangedAt?.getTime() === other.statusChangedAt?.getTime(),
      "la prenda ajena (de tu clóset real) no se modificó",
    );
  }
} finally {
  if (userId) {
    const objs = (await expectOk(
      await adminFetch(cfg, "/storage/v1/object/list/garments", {
        method: "POST",
        body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
      }),
      "listar",
    )) as { name: string }[];
    if (objs.length) {
      await adminFetch(cfg, "/storage/v1/object/garments", {
        method: "DELETE",
        body: JSON.stringify({ prefixes: objs.map((o) => `${userId}/${o.name}`) }),
      });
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

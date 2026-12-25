/**
 * Prueba de humo del inventario (1.12) contra Supabase real. Levanta la API en este mismo
 * proceso (no necesita pnpm dev) y usa un usuario temporal que borra al final.
 * Crea 150 prendas (140 con miniatura y 10 sin ella, como las subidas antes de las miniaturas) y mide el listado.
 *
 *   corepack pnpm --filter @pv/api smoke:inventory
 */
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { giveConsent } from "./lib/consent.ts";
import { confirmCreated } from "./lib/confirm.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

// Sin cola de etiquetado: la base es compartida y el worker de Render tomaría estas prendas.
process.env.TAG_ON_CREATE = "off";

const N = 150;
const WITHOUT_THUMB = 10;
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
const put = (url: string) =>
  fetch(url, { method: "PUT", body: TINY_PNG, headers: { "Content-Type": "image/png" } });

let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

/** Ejecuta fn sobre items con como mucho `limit` en paralelo. */
async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<unknown>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
    }),
  );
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
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
        "Accept-Encoding": "gzip",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      json: JSON.parse(text) as Record<string, unknown>,
      bytes: text.length,
      encoding: res.headers.get("content-encoding"),
    };
  };
  userId = ((await call("GET", "/v1/me")).json as { id: string }).id;

  // ── Preparación: 150 prendas repartidas en categorías ──
  const cats = ["TOP", "BOTTOM", "DRESS", "OUTERWEAR", "SHOES", "ACCESSORY"];
  process.stdout.write(`Creando ${N} prendas de prueba…`);
  for (let i = 0; i < N; i += 20) {
    const count = Math.min(20, N - i);
    const ups = (
      await call("POST", "/v1/uploads", {
        bucket: "garments",
        contentType: "image/webp",
        count,
        withThumbnails: true,
      })
    ).json.uploads as {
      storagePath: string;
      signedUploadUrl: string;
      thumb: { signedUploadUrl: string };
    }[];
    await pool(
      ups.map((u, k) => ({ u, idx: i + k })),
      10,
      async ({ u, idx }) => {
        await put(u.signedUploadUrl);
        if (idx >= WITHOUT_THUMB) await put(u.thumb.signedUploadUrl);
      },
    );
    const res = await call("POST", "/v1/garments", {
      items: ups.map((u, k) => ({
        photoPath: u.storagePath,
        category: cats[(i + k) % cats.length],
      })),
    });
    if ((res.json.results as { ok: boolean }[]).some((r) => !r.ok))
      throw new Error("falló la preparación");
    await confirmCreated(call, res.json.results);
  }
  console.log(" listo");

  // ── Listado: tiempo y tamaño ──
  const times: number[] = [];
  let list!: Awaited<ReturnType<typeof call>>;
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    list = await call("GET", "/v1/garments");
    times.push(performance.now() - t0);
  }
  const garments = list.json.garments as {
    id: string;
    code: string;
    thumbUrl: string | null;
    photoUrl: string | null;
  }[];
  const sorted = [...times].sort((a, b) => a - b);
  check(garments.length === N, `GET /v1/garments → ${garments.length} prendas`);
  check(
    sorted[2]! < 1500,
    `tiempo del listado (mediana de 5): ${Math.round(sorted[2]!)} ms (desde aquí, sin red móvil)`,
  );
  const wire = gzipSync(JSON.stringify(list.json)).length;
  check(
    list.encoding === "gzip",
    `respuesta comprimida: ${(list.bytes / 1024).toFixed(0)} KB → ~${(wire / 1024).toFixed(0)} KB por la red`,
  );
  check(
    garments.filter((g) => g.thumbUrl).length === N - WITHOUT_THUMB,
    `${N - WITHOUT_THUMB} con miniatura`,
  );
  check(
    garments.filter((g) => !g.thumbUrl).length === WITHOUT_THUMB &&
      garments.every((g) => g.thumbUrl ?? g.photoUrl),
    `${WITHOUT_THUMB} sin miniatura caen a la foto completa; el resto no firma la foto en el listado`,
  );
  const thumb = await fetch(garments.find((g) => g.thumbUrl)!.thumbUrl!);
  check(thumb.ok, `la miniatura firmada se puede ver → ${thumb.status}`);

  // ── Detalle y edición ──
  const target = garments[WITHOUT_THUMB]!;
  const detail = await call("GET", `/v1/garments/${target.id}`);
  check(
    detail.status === 200 &&
      detail.json.code === target.code &&
      "wearCount" in detail.json &&
      !!detail.json.photoUrl &&
      !!detail.json.thumbUrl,
    `detalle de ${target.code} con foto completa y miniatura`,
  );
  check(
    !("aiTags" in detail.json) && !("userId" in detail.json),
    "el detalle no expone aiTags ni userId",
  );

  const p1 = await call("PATCH", `/v1/garments/${target.id}`, {
    brand: " Koaj ",
    size: "M",
    priceCop: 89000,
    purchasedAt: "2026-11-02",
    notes: "",
  });
  check(
    p1.status === 200 &&
      p1.json.brand === "Koaj" &&
      p1.json.priceCop === 89000 &&
      p1.json.notes === null &&
      String(p1.json.purchasedAt).startsWith("2026-11-02") &&
      p1.json.tagsSource === "NONE",
    "editar marca/talla/precio/fecha guarda y no marca etiquetas como corregidas",
  );
  const p2 = await call("PATCH", `/v1/garments/${target.id}`, {
    primaryColor: "Verde Oliva",
    fit: "RELAXED",
  });
  check(
    p2.json.primaryColor === "verde oliva" &&
      p2.json.fit === "RELAXED" &&
      p2.json.tagsSource === "MANUAL",
    "corregir color/fit los normaliza y marca MANUAL",
  );
  const bad = await call("PATCH", `/v1/garments/${target.id}`, { status: "SOLD", code: "C999" });
  check(bad.status === 400, `estado y código no se editan por aquí → ${bad.status}`);
  const badFit = await call("PATCH", `/v1/garments/${target.id}`, { fit: "ANCHO" });
  check(badFit.status === 400, `fit inválido → ${badFit.status}`);

  // Prenda de otro usuario (la tuya real, si existe) o id inexistente → 404
  const other = await prisma.garment.findFirst({
    where: { userId: { not: userId } },
    select: { id: true },
  });
  const foreignId = other?.id ?? "00000000-0000-4000-8000-000000000000";
  const g404 = await call("GET", `/v1/garments/${foreignId}`);
  const p404 = await call("PATCH", `/v1/garments/${foreignId}`, { brand: "x" });
  check(
    g404.status === 404 && p404.status === 404,
    `prenda ajena o inexistente → ${g404.status}/${p404.status}`,
  );
  check((await call("GET", "/v1/garments/no-es-uuid")).status === 404, "id mal formado → 404");

  // Archivadas
  await prisma.garment.update({ where: { id: garments[0]!.id }, data: { status: "SOLD" } });
  const act = (await call("GET", "/v1/garments")).json.garments as unknown[];
  const arch = (await call("GET", "/v1/garments?archived=1")).json.garments as { id: string }[];
  check(
    act.length === N - 1 && arch.length === 1 && arch[0]!.id === garments[0]!.id,
    "vendida sale del inventario y aparece en ?archived=1",
  );
} finally {
  if (userId) {
    for (;;) {
      const list = (await expectOk(
        await adminFetch(cfg, "/storage/v1/object/list/garments", {
          method: "POST",
          body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
        }),
        "listar fotos",
      )) as { name: string }[];
      if (!list.length) break;
      await adminFetch(cfg, "/storage/v1/object/garments", {
        method: "DELETE",
        body: JSON.stringify({ prefixes: list.map((o) => `${userId}/${o.name}`) }),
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

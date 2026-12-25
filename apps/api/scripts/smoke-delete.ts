/**
 * Prueba de humo de consentimiento y "borrar todo" (1.14) contra Supabase real.
 * Crea un usuario temporal, le llena datos en todas partes y lo borra con DELETE /v1/me/data.
 * Criterio: tras borrar, 0 filas del usuario, 0 objetos en Storage bajo su prefijo y cuenta eliminada.
 *
 *   corepack pnpm --filter @pv/api smoke:delete
 */
import type { AddressInfo } from "node:net";
import { Prisma, PrismaClient } from "@prisma/client";
import { STORAGE_BUCKETS } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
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

/** Todas las tablas con userId, sacadas del esquema: si mañana se agrega una, la prueba la cuenta sola. */
const USER_MODELS = Prisma.dmmf.datamodel.models
  .filter((m) => m.fields.some((f) => f.name === "userId"))
  .map((m) => m.name[0]!.toLowerCase() + m.name.slice(1));

async function countRows(userId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const m of USER_MODELS) {
    const delegate = (prisma as unknown as Record<string, { count(a: object): Promise<number> }>)[
      m
    ]!;
    const n = await delegate.count({ where: { userId } });
    if (n) out[m] = n;
  }
  const u = await prisma.user.count({ where: { id: userId } });
  if (u) out.user = u;
  return out;
}

async function countObjects(userId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const b of STORAGE_BUCKETS) {
    const rows = (await expectOk(
      await adminFetch(cfg, `/storage/v1/object/list/${b}`, {
        method: "POST",
        body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
      }),
      `listar ${b}`,
    )) as unknown[];
    if (rows.length) out[b] = rows.length;
  }
  return out;
}

const fmt = (o: Record<string, number>) =>
  Object.entries(o)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ") || "nada";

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

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const upload = async (bucket: string, count: number, withThumbnails = false) => {
    const r = await call("POST", "/v1/uploads", {
      bucket,
      contentType: "image/png",
      count,
      withThumbnails,
    });
    const ups = r.json.uploads as {
      storagePath: string;
      signedUploadUrl: string;
      thumb?: { storagePath: string; signedUploadUrl: string };
    }[];
    await Promise.all(
      ups.flatMap((u) =>
        [u, ...(u.thumb ? [u.thumb] : [])].map((x) =>
          fetch(x.signedUploadUrl, {
            method: "PUT",
            body: TINY_PNG,
            headers: { "Content-Type": "image/png" },
          }),
        ),
      ),
    );
    return ups.map((u) => u.storagePath);
  };

  // --- Consentimiento ---
  const me0 = (await call("GET", "/v1/me")).json;
  userId = me0.id as string;
  check(
    me0.consent?.service === false && me0.consents === undefined,
    "usuario nuevo: sin consentimiento (y el JSON interno no se expone)",
  );
  const blocked = await call("POST", "/v1/uploads", {
    bucket: "garments",
    contentType: "image/png",
  });
  check(
    blocked.status === 403 && blocked.json.error?.code === "consent_required",
    `sin consentimiento no se puede subir → ${blocked.status}`,
  );
  const noService = await call("POST", "/v1/me/consent", { service: false, research: true });
  check(noService.status === 400, `consentir sin aceptar el servicio → ${noService.status}`);

  const c1 = (await call("POST", "/v1/me/consent", { service: true })).json;
  const stored = (await prisma.user.findUniqueOrThrow({ where: { id: userId } }))
    .consents as Record<string, { v?: number; at: string; value?: boolean }>;
  check(
    c1.consent.service === true &&
      c1.consent.research === false &&
      stored.service?.v === 1 &&
      !!Date.parse(stored.service.at),
    "aceptar registra versión y fecha; investigación queda desmarcada por defecto",
  );
  const c2 = (await call("POST", "/v1/me/consent", { service: true, research: true })).json;
  check(
    c2.consent.research === true && c2.consent.serviceAt === c1.consent.serviceAt,
    "activar investigación no cambia la fecha del consentimiento del servicio",
  );

  // --- Llenar datos en todas partes ---
  const gPaths = await upload("garments", 2, true);
  const created = (
    await call("POST", "/v1/garments", {
      items: gPaths.map((p) => ({ photoPath: p, category: "TOP" })),
    })
  ).json.results as {
    garment: { id: string };
  }[];
  const [bodyPath] = await upload("body-photos", 1);
  await call("POST", "/v1/body-photos", { type: "BODY_FRONT", storagePath: bodyPath });
  await call("PUT", "/v1/profile", {
    targetStyle: "Prueba",
    rules: [{ tipo: "otra", texto: "regla" }],
  });
  await call("PATCH", "/v1/me", { displayName: "Prueba borrar", completeOnboarding: true });
  // Buckets que aún no tienen endpoint (F2/F6): se suben directo con la service key.
  for (const b of ["evaluations", "tryon"]) {
    await expectOk(
      await adminFetch(cfg, `/storage/v1/object/${b}/${userId}/${crypto.randomUUID()}.png`, {
        method: "POST",
        body: TINY_PNG,
        headers: { "Content-Type": "image/png" },
      }),
      `subir a ${b}`,
    );
  }
  // Tablas de fases siguientes, directo en la base.
  const g1 = created[0]!.garment.id;
  const outfit = await prisma.outfit.create({
    data: {
      userId,
      origin: "MANUAL",
      signature: "C1+C2",
      items: { create: created.map((c, i) => ({ garmentId: c.garment.id, layer: i })) },
    },
  });
  await prisma.wearLog.create({
    data: {
      userId,
      outfitId: outfit.id,
      wornOn: new Date(),
      items: { create: [{ garmentId: g1 }] },
    },
  });
  await prisma.alert.create({ data: { userId, garmentId: g1, type: "ROTATE_30D" } });
  const aiLog = await prisma.aiCallLog.create({
    data: {
      userId,
      task: "smoke",
      model: "x",
      promptVersion: "0",
      inputTokens: 1,
      outputTokens: 1,
      latencyMs: 1,
      ok: true,
    },
  });

  const rowsBefore = await countRows(userId);
  const objsBefore = await countObjects(userId);
  console.log(`  antes: filas → ${fmt(rowsBefore)}`);
  console.log(`  antes: archivos → ${fmt(objsBefore)}`);
  check(Object.keys(objsBefore).length === STORAGE_BUCKETS.length, "hay archivos en los 4 buckets");

  // --- Borrar todo ---
  const noConfirm = await call("DELETE", "/v1/me/data");
  const wrongConfirm = await call("DELETE", "/v1/me/data", { confirm: "borrar?" });
  check(
    noConfirm.status === 400 && wrongConfirm.status === 400,
    `sin escribir BORRAR no borra → ${noConfirm.status}, ${wrongConfirm.status}`,
  );
  check(
    Object.keys(await countRows(userId)).length === Object.keys(rowsBefore).length,
    "y no tocó nada",
  );

  const t0 = Date.now();
  const del = await call("DELETE", "/v1/me/data", { confirm: "BORRAR" });
  check(
    del.status === 200 && del.json.deleted === true,
    `DELETE /v1/me/data → ${del.status}, ${del.json.objects} archivos (${Date.now() - t0} ms)`,
  );

  const rowsAfter = await countRows(userId);
  const objsAfter = await countObjects(userId);
  check(
    Object.keys(rowsAfter).length === 0,
    `0 filas del usuario en ${USER_MODELS.length + 1} tablas → ${fmt(rowsAfter)}`,
  );
  const orphanItems =
    (await prisma.outfitItem.count({ where: { outfitId: outfit.id } })) +
    (await prisma.wearLogItem.count({ where: { garmentId: g1 } }));
  check(orphanItems === 0, "tampoco quedan filas hijas (prendas de outfits y de usos)");
  check(
    Object.keys(objsAfter).length === 0,
    `0 archivos bajo su prefijo en los 4 buckets → ${fmt(objsAfter)}`,
  );
  const authRes = await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`);
  check(authRes.status === 404, `cuenta eliminada en Supabase Auth → ${authRes.status}`);
  const log = await prisma.aiCallLog.findUnique({ where: { id: aiLog.id } });
  check(log?.userId === null, "el registro de uso de IA queda sin dueño (solo tokens y tiempos)");

  // El JWT sigue siendo válido un rato: no debe resucitar al usuario.
  const ghost = await call("GET", "/v1/me");
  check(ghost.status === 401, `la sesión vieja ya no sirve → ${ghost.status}`);
  check(
    (await prisma.user.count({ where: { authId: authUser.id } })) === 0,
    "y no se recreó el usuario",
  );
  await prisma.aiCallLog.delete({ where: { id: aiLog.id } });
} finally {
  // Por si algo falló antes de borrar.
  if (userId) {
    for (const b of STORAGE_BUCKETS) {
      const rows = (await (
        await adminFetch(cfg, `/storage/v1/object/list/${b}`, {
          method: "POST",
          body: JSON.stringify({ prefix: `${userId}/`, limit: 1000 }),
        })
      ).json()) as { name: string }[];
      if (Array.isArray(rows) && rows.length) {
        await adminFetch(cfg, `/storage/v1/object/${b}`, {
          method: "DELETE",
          body: JSON.stringify({ prefixes: rows.map((r) => `${userId}/${r.name}`) }),
        });
      }
    }
    await prisma.aiCallLog.deleteMany({ where: { userId } });
  }
  await prisma.user.deleteMany({ where: { authId: authUser.id } });
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
  server.close();
  console.log("(limpieza hecha)");
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

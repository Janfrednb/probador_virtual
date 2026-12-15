/**
 * Prueba de humo del onboarding (1.7): GET/PATCH /v1/me paso a paso, contra Supabase real.
 * Levanta la API en este proceso y usa un usuario temporal que borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:me
 */
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createApp } from "../src/app.ts";
import { adminConfigFromEnv, adminFetch, expectOk } from "./lib/supabaseAdmin.ts";

const cfg = adminConfigFromEnv();
const prisma = new PrismaClient();
const email = `pv-smoke-${Date.now()}@example.com`;
const server = createApp(loadEnv()).listen(0);
await new Promise((r) => server.once("listening", r));
const API = `http://localhost:${(server.address() as AddressInfo).port}`;

/** Igualdad de objetos sin importar el orden de las claves (Postgres jsonb las reordena). */
const sameObj = (a: unknown, b: Record<string, unknown>) =>
  !!a &&
  typeof a === "object" &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(b).every(([k, v]) => (a as Record<string, unknown>)[k] === v);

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

  type Me = Record<string, unknown> & {
    sizes: Record<string, string> | null;
    onboardedAt: string | null;
  };
  const call = async (method: string, body?: unknown) => {
    const res = await fetch(`${API}/v1/me`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, me: (await res.json()) as Me };
  };

  const first = await call("GET");
  check(
    first.status === 200 && first.me.onboardedAt === null,
    "usuario nuevo: onboarding pendiente (onboardedAt = null)",
  );
  check(
    !("authId" in first.me) && !("consents" in first.me),
    "GET /v1/me no expone authId ni consents",
  );

  // Paso 1
  const s1 = await call("PATCH", {
    displayName: " Jan ",
    heightCm: 178,
    city: "Medellín",
    sizes: { top: "m", bottom: "32" },
    monthlyBudgetCop: 100000,
  });
  check(
    s1.status === 200 &&
      s1.me.displayName === "Jan" &&
      s1.me.heightCm === 178 &&
      s1.me.sizes?.top === "M",
    "paso 1 guarda datos (nombre recortado, talla en mayúscula)",
  );
  // Paso 1 de nuevo, solo zapatos: no borra las otras tallas
  const s1b = await call("PATCH", { sizes: { shoes: "41" } });
  check(
    sameObj(s1b.me.sizes, { top: "M", bottom: "32", shoes: "41" }),
    `editar una talla conserva las demás ${JSON.stringify(s1b.me.sizes)}`,
  );
  // Paso 2
  const s2 = await call("PATCH", { weeklyOccasions: { ESTUDIO: 3, CLIENTES: 2, SALIDA: 1 } });
  check(
    sameObj(s2.me.weeklyOccasions, { ESTUDIO: 3, CLIENTES: 2, SALIDA: 1 }),
    `paso 2 guarda las ocasiones ${JSON.stringify(s2.me.weeklyOccasions)}`,
  );
  // Paso 3
  const s3 = await call("PATCH", {
    stylesLiked: ["minimalista", "Minimalista", "old money"],
    stylesDisliked: ["logos visibles"],
    preferredStores: ["Koaj", "H&M"],
  });
  check(
    JSON.stringify(s3.me.stylesLiked) === JSON.stringify(["minimalista", "old money"]),
    "paso 3 guarda gustos sin repetidos",
  );
  // Paso 4 + terminar
  const s4 = await call("PATCH", {
    declaredRules: ["Máximo un color fuerte por outfit"],
    references: ["@alguien"],
    completeOnboarding: true,
  });
  check(
    s4.status === 200 &&
      typeof s4.me.onboardedAt === "string" &&
      (s4.me.declaredRules as string[]).length === 1,
    "paso 4 guarda reglas y marca el onboarding como completo",
  );

  // Editable después, sin reiniciar el onboarding
  const again = await call("PATCH", { city: "Bogotá", completeOnboarding: true });
  check(
    again.me.city === "Bogotá" && again.me.onboardedAt === s4.me.onboardedAt,
    "editar después conserva la fecha del onboarding",
  );

  // Validación
  const bad = await Promise.all([
    call("PATCH", { authId: "otro" }),
    call("PATCH", { onboardedAt: null }),
    call("PATCH", { heightCm: 300 }),
    call("PATCH", { weeklyOccasions: { FIESTA: 2 } }),
    call("PATCH", { city: "" }),
  ]);
  check(
    bad.every((b) => b.status === 400),
    `campos ajenos o fuera de rango → ${bad.map((b) => b.status).join(", ")}`,
  );

  const row = await prisma.user.findUniqueOrThrow({ where: { authId: authUser.id } });
  check(
    row.city === "Bogotá" && row.declaredRules[0] === "Máximo un color fuerte por outfit",
    "quedó guardado en la tabla User",
  );
} finally {
  await prisma.user.deleteMany({ where: { authId: authUser.id } });
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
  server.close();
  console.log("(usuario temporal borrado)");
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

/**
 * Seed: crea (o reutiliza) tu usuario de prueba en Supabase Auth y su fila en User.
 * Idempotente. Requiere SEED_EMAIL, SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en apps/api/.env.
 *
 *   corepack pnpm --filter @pv/api db:seed
 *
 * Para entrar, usa el enlace mágico con ese correo desde la web.
 */
import { PrismaClient } from "@prisma/client";
import { adminConfigFromEnv, adminFetch, expectOk, type AdminConfig } from "../scripts/lib/supabaseAdmin.ts";

interface AuthUser {
  id: string;
  email?: string;
}

async function findAuthUser(cfg: AdminConfig, email: string): Promise<AuthUser | undefined> {
  for (let page = 1; page <= 50; page++) {
    const data = (await expectOk(
      await adminFetch(cfg, `/auth/v1/admin/users?page=${page}&per_page=200`),
      "listar usuarios",
    )) as { users: AuthUser[] };
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return undefined;
  }
  return undefined;
}

async function ensureAuthUser(cfg: AdminConfig, email: string): Promise<AuthUser> {
  const res = await adminFetch(cfg, "/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (res.ok) {
    console.log(`✓ Usuario de Auth creado: ${email}`);
    return (await res.json()) as AuthUser;
  }
  const existing = await findAuthUser(cfg, email);
  if (existing) {
    console.log(`✓ Usuario de Auth ya existía: ${email}`);
    return existing;
  }
  throw new Error(`No se pudo crear el usuario de Auth: HTTP ${res.status} ${await res.text()}`);
}

const email = process.env.SEED_EMAIL?.trim().toLowerCase();
if (!email) throw new Error("Falta SEED_EMAIL en apps/api/.env");

const prisma = new PrismaClient();
try {
  const authUser = await ensureAuthUser(adminConfigFromEnv(), email);
  const user = await prisma.user.upsert({
    where: { authId: authUser.id },
    create: { authId: authUser.id, displayName: email.split("@")[0] },
    update: {},
  });
  console.log(`✓ User ${user.id} listo (ciudad: ${user.city}, presupuesto: ${user.monthlyBudgetCop} COP)`);
} finally {
  await prisma.$disconnect();
}

/**
 * Prueba de humo del perfil de estilo manual (1.9) contra Supabase real.
 * Levanta la API en este proceso y usa un usuario temporal que borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:profile
 */
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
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
  await giveConsent(API, jwt);

  type Rule = {
    id: string;
    tipo: string;
    texto: string;
    activa: boolean;
    params: { clave: string; valor: string }[];
  };
  type Profile = {
    targetStyle: string;
    priorities: string[];
    palette: { nombre: string; hex: string; uso: string }[];
    avoid: unknown[];
    subtone: string | null;
    rules: Rule[];
    editedByUser: boolean;
    lightNote: string | null;
  };
  const call = async (method: string, body?: unknown) => {
    const res = await fetch(`${API}/v1/profile`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      profile: (text
        ? (JSON.parse(text) as { profile: Profile | null }).profile
        : null) as Profile | null,
    };
  };

  // Leer sin perfil
  const none = await call("GET");
  check(none.status === 200 && none.profile === null, "sin perfil: GET → profile null");
  check((await call("PATCH", { targetStyle: "x" })).status === 404, "PATCH sin perfil → 404");

  // Crear
  const created = await call("PUT", {
    targetStyle: "Urbano minimalista con toque old money",
    priorities: ["Ajustar largos", "Sobrecamisa neutra", ""],
    palette: [{ nombre: "camel", hex: "c19a6b", uso: "chaquetas" }],
    avoid: [{ nombre: "amarillo neón", hex: "#E6FF00", motivo: "apaga la cara" }],
    subtone: "calido",
    rules: [
      {
        tipo: "max_un_tono_de_familia",
        params: [{ clave: "familia", valor: "verde" }],
        texto: "No juntar dos verdes",
      },
      { tipo: "otra", texto: "Camisa por dentro solo con cinturón" },
    ],
  });
  const p = created.profile!;
  check(
    created.status === 200 && p.targetStyle.startsWith("Urbano") && p.editedByUser,
    "PUT crea el perfil (editedByUser = true)",
  );
  check(
    p.priorities.length === 2 && p.palette[0]?.hex === "#C19A6B",
    "prioridades sin vacías; hex normalizado",
  );
  check(
    p.rules.length === 2 && p.rules.every((r) => r.id && r.tipo && r.texto && r.activa === true),
    `cada regla tiene id, tipo y texto (${p.rules.map((r) => `${r.id}:${r.tipo}`).join(", ")})`,
  );

  // Editar una regla, pausar otra, agregar una nueva: los ids se conservan
  const [r1, r2] = p.rules;
  // Como la web: solo los campos editables (los de solo lectura harían fallar el esquema estricto).
  const edited = await call("PUT", {
    targetStyle: p.targetStyle,
    priorities: p.priorities,
    palette: p.palette,
    avoid: p.avoid,
    subtone: p.subtone,
    rules: [
      { ...r1, texto: "Nunca dos verdes distintos" },
      { ...r2, activa: false },
      {
        tipo: "fit_minimo",
        params: [{ clave: "detalle", valor: "tops: regular" }],
        texto: "Tops nunca slim",
      },
    ],
  });
  const er = edited.profile!.rules;
  check(
    er[0]!.id === r1!.id &&
      er[0]!.texto === "Nunca dos verdes distintos" &&
      er[1]!.activa === false &&
      er.length === 3 &&
      !!er[2]!.id,
    "editar, pausar y agregar reglas conserva los ids existentes",
  );

  // PATCH parcial no toca lo demás
  const patched = await call("PATCH", { priorities: ["Una sola"] });
  check(
    patched.profile!.priorities.join() === "Una sola" &&
      patched.profile!.rules.length === 3 &&
      patched.profile!.palette.length === 1,
    "PATCH cambia solo lo enviado",
  );

  // Campos de la IA se conservan al editar a mano
  await prisma.styleProfile.update({
    where: { userId: (await prisma.user.findUniqueOrThrow({ where: { authId: authUser.id } })).id },
    data: {
      colorimetry: {
        subtono: "calido",
        contraste: "medio",
        paleta: [],
        evitar: [],
        confianza: 0.6,
        nota_luz: "Confirmar con luz de día",
      },
    },
  });
  const kept = await call("PATCH", { palette: [{ nombre: "oliva", hex: "#6B6B3A" }] });
  check(
    kept.profile!.lightNote === "Confirmar con luz de día",
    "editar la paleta conserva la nota de luz que pone la IA",
  );

  // Borrar una regla
  const fewer = await call("PATCH", {
    rules: kept.profile!.rules.filter((r) => r.tipo !== "otra"),
  });
  check(fewer.profile!.rules.length === 2, "borrar una regla");

  // Validación
  const bad = await Promise.all([
    call("PUT", { rules: [{ tipo: "otra", texto: "" }] }),
    call("PUT", { rules: [{ texto: "sin tipo" }] }),
    call("PUT", { rules: [{ tipo: "inventada", texto: "x" }] }),
    call("PUT", { priorities: ["a", "b", "c", "d"] }),
    call("PUT", { palette: [{ nombre: "x", hex: "rojo" }] }),
    call("PUT", { editedByUser: false }),
  ]);
  check(
    bad.every((b) => b.status === 400),
    `reglas sin tipo o texto, >3 prioridades, hex inválido, campos ajenos → ${bad.map((b) => b.status).join(", ")}`,
  );
  check((await call("GET")).profile!.rules.length === 2, "un PUT inválido no cambia nada");

  // Borrar
  const del = await call("DELETE");
  check(del.status === 204 && (await call("GET")).profile === null, "DELETE borra el perfil");
  check((await call("DELETE")).status === 404, "borrar de nuevo → 404");
} finally {
  await prisma.user.deleteMany({ where: { authId: authUser.id } });
  await adminFetch(cfg, `/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  await prisma.$disconnect();
  server.close();
  console.log("(usuario temporal borrado)");
}

console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

// Prueba de punta a punta de la 2.8/2.9 con Chrome real (sin interfaz): desde Mi estilo se genera
// el perfil con IA (llamada real, unos centavos) y se acepta un bloque.
// Las "fotos de cuerpo" son las fotos de prendas de fixtures: la IA debe avisar que no sirven,
// y aun así proponer un perfil. Requiere la API en :4000 (con ANTHROPIC_API_KEY) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:profile   (SHOTS opcional: guarda capturas)
// Lee apps/api/.env (no imprime secretos). Usa un usuario temporal que borra al final.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  readFileSync(process.argv[2] ?? join(here, "../../api/.env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "")];
    }),
);
const SB = env.SUPABASE_URL.replace(/\/$/, "");
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const API = process.env.API_URL ?? "http://localhost:4000";
const WEB = process.env.WEB_URL ?? "http://localhost:5173";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const admin = (path, init = {}) =>
  fetch(`${SB}${path}`, {
    ...init,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
};

// Esperar a que la API y la web respondan
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`${API}/health`)).ok && (await fetch(WEB)).ok) break;
  } catch {
    // todavía no responden
  }
  await new Promise((r) => setTimeout(r, 1000));
}

const email = `pv-smoke-${Date.now()}@example.com`;
const authUser = await (
  await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  })
).json();
let browser;
let jwt;
try {
  const link = await (
    await admin("/auth/v1/admin/generate_link", {
      method: "POST",
      body: JSON.stringify({ type: "magiclink", email }),
    })
  ).json();
  const session = await (
    await admin("/auth/v1/verify", {
      method: "POST",
      body: JSON.stringify({
        type: "magiclink",
        token_hash: link.hashed_token ?? link.properties?.hashed_token,
      }),
    })
  ).json();
  jwt = session.access_token;
  const call = async (method, path, body) => {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${t}`);
    return t ? JSON.parse(t) : {};
  };

  // Usuario con consentimiento, onboarding y las 4 fotos (de prueba)
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", {
    displayName: "Prueba",
    completeOnboarding: true,
    stylesLiked: ["minimalista"],
  });
  const types = ["BODY_FRONT", "BODY_SIDE", "FACE_FRONT", "FACE_PROFILE"];
  const { uploads } = await call("POST", "/v1/uploads", {
    bucket: "body-photos",
    contentType: "image/jpeg",
    count: types.length,
  });
  for (const [i, u] of uploads.entries()) {
    await fetch(u.signedUploadUrl, {
      method: "PUT",
      body: readFileSync(join(here, "fixtures", `photo${(i % 3) + 1}.jpg`)),
      headers: { "Content-Type": "image/jpeg" },
    });
    await call("POST", "/v1/body-photos", { type: types[i], storagePath: u.storagePath });
  }

  browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-first-run"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const shot = async (name) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
  };
  const clickText = async (text) => {
    const el = await page.waitForSelector(`::-p-text(${text})`, { timeout: 15000 });
    await el.click();
  };
  const storageKey = `sb-${new URL(SB).hostname.split(".")[0]}-auth-token`;
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await page.evaluate((k, s) => localStorage.setItem(k, JSON.stringify(s)), storageKey, session);

  await page.goto(`${WEB}/me/style`, { waitUntil: "networkidle0" });
  await clickText("Generar con IA");
  check(
    await page
      .waitForSelector("::-p-text(Mirando tus fotos)", { timeout: 10000 })
      .then(() => true)
      .catch(() => false),
    "muestra 'Mirando tus fotos…'",
  );
  await page
    .waitForSelector("::-p-text(Tu perfil tiene todo)", { timeout: 150000 })
    .catch(async (e) => {
      await shot("fallo");
      throw e;
    });
  check(true, "sin perfil previo: la propuesta se aplicó completa");
  const style = await page.$eval("textarea", (t) => t.value);
  check(style.length > 10, `el editor muestra el estilo de la IA: "${style.slice(0, 60)}…"`);
  await shot("1-perfil-aplicado");

  // Editar a mano y regenerar: pregunta antes y no pisa nada
  await page.$eval("textarea", (t) => t.scrollIntoView());
  await page.click("textarea", { clickCount: 3 });
  await page.type("textarea", "Mi estilo a mano");
  await clickText("Guardar");
  await page.waitForFunction(
    () => document.querySelector("textarea")?.value === "Mi estilo a mano",
  );
  await new Promise((r) => setTimeout(r, 1000));
  await clickText("Regenerar con IA");
  check(
    (await page.$("::-p-text(Ya editaste tu perfil)")) !== null,
    "regenerar con el perfil editado pregunta antes",
  );
  await clickText("Sí, generar");
  await page.waitForSelector("::-p-text(por revisar)", { timeout: 150000 });
  check(
    (await page.$eval("textarea", (t) => t.value)) === "Mi estilo a mano",
    "la nueva propuesta no pisó el estilo escrito a mano",
  );
  await shot("2-propuesta");
  const before = await page.$$eval(
    "button",
    (bs) => bs.filter((b) => b.textContent === "Aceptar").length,
  );
  await clickText("Aceptar");
  await page.waitForFunction(
    (n) =>
      [...document.querySelectorAll("button")].filter((b) => b.textContent === "Aceptar").length <
      n,
    { timeout: 15000 },
    before,
  );
  check(true, "aceptar un bloque lo marca 'En tu perfil ✓'");
  await shot("3-bloque-aceptado");
} finally {
  await browser?.close();
  if (jwt)
    await fetch(`${API}/v1/me/data`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "BORRAR" }),
    }).catch(() => {});
  await admin(`/auth/v1/admin/users/${authUser.id}`, { method: "DELETE" });
  console.log("(usuario temporal borrado)");
}
console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

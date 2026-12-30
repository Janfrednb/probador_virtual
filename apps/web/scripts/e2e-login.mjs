// Prueba de punta a punta del ingreso con contraseña (sin enlaces) y de la pantalla principal.
// Requiere la API en :4000 arrancada con ACCESS_CODE igual a E2E_ACCESS_CODE, y la web en :5173.
//   E2E_ACCESS_CODE=… SHOTS=carpeta corepack pnpm --filter @pv/web e2e:login   (SHOTS opcional)
// Lee apps/api/.env (no imprime secretos). Usa una cuenta temporal que borra al final.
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
const CODE = process.env.E2E_ACCESS_CODE;
if (!CODE) throw new Error("Falta E2E_ACCESS_CODE");
const email = `pv-login-${Date.now()}@example.com`;
const pass1 = `Prueba-${Math.random().toString(36).slice(2, 10)}`;
const pass2 = `${pass1}-2`;
const storageKey = `sb-${new URL(SB).hostname.split(".")[0]}-auth-token`;
let browser;
try {
  browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-first-run"],
  });
  let page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const shot = async (name) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
  };
  const clickText = async (text) =>
    (await page.waitForSelector(`::-p-text(${text})`, { timeout: 15000 })).click();
  const fill = async (label, value) => {
    const el = await page.waitForSelector(`::-p-aria(${label})`);
    await el.click({ clickCount: 3 });
    await el.type(value);
  };
  const loggedIn = async () => {
    await page
      .waitForFunction(() => !document.querySelector("input[aria-label='Correo']"), {
        timeout: 20000,
      })
      .catch(async () => {
        const alert = await page.$eval("[role=alert]", (e) => e.textContent).catch(() => "—");
        throw new Error(`No entró. Mensaje: ${alert}`);
      });
  };

  // 1) Pantalla de ingreso: correo y contraseña, sin enlaces
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Hola de nuevo)");
  check(!(await page.$("::-p-text(enlace)")), "ya no ofrece entrar con enlace");
  await shot("1-ingreso");

  // 2) Primera vez: código equivocado → error claro
  await clickText("¿Primera vez o se te olvidó la contraseña?");
  await fill("Correo", email);
  await fill("Contraseña nueva", pass1);
  await fill("Código de acceso", "codigo-equivocado");
  await clickText("Guardar y entrar");
  await page.waitForSelector("::-p-text(no es correcto)");
  check(true, "código equivocado: no crea la cuenta");
  await shot("2-crear");

  // 3) Con el código bueno crea la cuenta y entra, sin correo
  await fill("Código de acceso", CODE);
  await clickText("Guardar y entrar");
  await loggedIn();
  check(true, "con el código crea la cuenta y entra");

  // 4) La sesión queda abierta al volver a abrir la app
  await page.reload({ waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1000));
  check(!(await page.$("input[aria-label='Correo']")), "al volver a abrir sigue adentro");

  const session = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), storageKey);
  const jwt = session.access_token;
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
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba Login", completeOnboarding: true });
  // Consentimiento y bienvenida se dieron por la API: se abre la app en un equipo "nuevo"
  // (sin la caché local de antes) con la misma sesión.
  page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await page.evaluate((k, v) => localStorage.setItem(k, JSON.stringify(v)), storageKey, session);

  // 5) Pantalla principal vacía: 3 pasos
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Arma tu clóset en 3 pasos)").catch(async (e) => {
    await shot("fallo-inicio");
    console.log(`  url: ${page.url()}`);
    throw e;
  });
  check(!!(await page.$("::-p-text(Hola, Prueba)")), "saluda por el nombre");
  await shot("3-inicio-vacio");

  // 6) Con prendas: acción principal, herramientas en cuadrícula y categorías
  for (const [cat, n] of [
    ["TOP", 2],
    ["BOTTOM", 1],
  ]) {
    await page.goto(`${WEB}/closet/add?category=${cat}`, { waitUntil: "networkidle0" });
    const input = await page.waitForSelector("input[type=file][multiple]:not([capture])");
    await input.uploadFile(
      ...Array.from({ length: n }, (_, i) => join(here, "fixtures", `photo${i + 1}.jpg`)),
    );
    await page.waitForFunction(
      (n) => document.querySelectorAll("input[placeholder='Nombre (opcional)']").length === n,
      {},
      n,
    );
    await clickText(`Guardar ${n} en`);
    await page.waitForFunction(() => /guardadas?\./.test(document.body.innerText), {
      timeout: 60000,
    });
  }
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(¿Qué me pongo hoy?)");
  const tools = await page.$$eval("section ul.grid-cols-3 a", (as) => as.length);
  check(tools >= 9, `herramientas en cuadrícula (${tools} accesos)`);
  check(!!(await page.$("::-p-text(Pendientes)")), "los pendientes van juntos");
  await new Promise((r) => setTimeout(r, 1500));
  await shot("4-inicio");

  // 7) Cerrar sesión y entrar con la contraseña
  await page.evaluate(() => localStorage.clear());
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Hola de nuevo)");
  await fill("Correo", email);
  await fill("Contraseña", "mala-contraseña");
  await clickText("Entrar");
  await page.waitForSelector("::-p-text(Correo o contraseña incorrectos)");
  check(true, "contraseña mala: mensaje claro");
  await fill("Contraseña", pass1);
  await clickText("Entrar");
  await loggedIn();
  check(true, "entra con correo y contraseña");

  // 8) Se olvidó: con el código pone una nueva y entra
  await page.evaluate(() => localStorage.clear());
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await clickText("¿Primera vez o se te olvidó la contraseña?");
  await fill("Correo", email);
  await fill("Contraseña nueva", pass2);
  await fill("Código de acceso", CODE);
  await clickText("Guardar y entrar");
  await loggedIn();
  check(true, "cambia la contraseña olvidada con el código");

  const s2 = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), storageKey);
  await fetch(`${API}/v1/me/data`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${s2.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "BORRAR" }),
  });
} finally {
  await browser?.close();
  // Por si quedó a medias: borrar la cuenta temporal.
  const list = await (await admin("/auth/v1/admin/users?page=1&per_page=1000")).json();
  const u = list.users?.find((x) => x.email === email);
  if (u) await admin(`/auth/v1/admin/users/${u.id}`, { method: "DELETE" });
  console.log("(cuenta temporal borrada)");
}
console.log(failures ? `\n${failures} comprobación(es) fallaron` : "\nTodo bien");
process.exit(failures ? 1 : 0);

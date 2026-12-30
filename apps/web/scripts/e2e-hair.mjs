// Prueba de punta a punta de la Fase 7 (pelo y barba) con Chrome real (sin interfaz) y la IA real.
// Usa una cara DIBUJADA (fixtures/face.png), no fotos de personas. Requiere la API en :4000 y la
// web en :5173.   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:hair   (SHOTS opcional)
// Lee apps/api/.env (no imprime secretos). Usa un usuario temporal que borra al final.
//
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

  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba", completeOnboarding: true });

  browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-first-run"],
  });
  const page = await browser.newPage();
  if (process.env.DEBUG) {
    page.on("console", (m) => console.log(`  [consola] ${m.type()}: ${m.text().slice(0, 300)}`));
    page.on("pageerror", (e) => console.log(`  [error] ${e.message.slice(0, 300)}`));
    page.on("requestfailed", (r) =>
      console.log(`  [red] ${r.url().slice(0, 120)} ${r.failure()?.errorText}`),
    );
  }
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const shot = async (name) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
  };
  // Reintenta si React vuelve a dibujar el elemento justo al tocarlo ("detached").
  const clickText = async (text) => {
    for (let i = 0; ; i++) {
      const el = await page.waitForSelector(`::-p-text(${text})`, { timeout: 15000 });
      try {
        return await el.click();
      } catch (err) {
        if (i >= 3 || !String(err).includes("detached")) throw err;
        await new Promise((r) => setTimeout(r, 300));
        // El toque sí llegó y el botón cambió de texto: listo.
        if (!(await page.$(`::-p-text(${text})`))) return;
      }
    }
  };
  const storageKey = `sb-${new URL(SB).hostname.split(".")[0]}-auth-token`;
  await page.goto(WEB, { waitUntil: "networkidle0" });
  await page.evaluate((k, s) => localStorage.setItem(k, JSON.stringify(s)), storageKey, session);

  const face = join(here, "fixtures", "face.png");

  // 1) Pelo y barba
  await page.goto(`${WEB}/hair`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Analizar)");
  check(true, "abre Pelo y barba");

  // 2) Fotos de frente y de perfil desde la galería, y qué busca
  await (await page.$("input[aria-label='De frente: elegir de la galería']")).uploadFile(face);
  await (
    await page.$("input[aria-label='De perfil (opcional): elegir de la galería']")
  ).uploadFile(face);
  await page.type("input[placeholder^='Algo fácil']", "algo fácil de peinar");
  await clickText("Analizar");
  const t0 = Date.now();
  await page.waitForFunction(() => /\/hair\/[0-9a-f-]{36}$/.test(location.pathname), {
    timeout: 120000,
  });
  await page.waitForSelector("::-p-text(Para el barbero)", { timeout: 30000 });
  check(true, `análisis listo en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const text1 = await page.evaluate(() => document.querySelector("main")?.innerText ?? "");
  check(/Peinado diario/.test(text1), "muestra el peinado diario");
  check(/Opción 2/.test(text1) || /Volver cada/.test(text1), "muestra los cortes");
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll("main img")].filter((i) => i.naturalWidth > 0).length >= 2,
      { timeout: 15000 },
    )
    .catch(() => {});

  const imgs = await page.$$eval(
    "main img",
    (xs) => xs.filter((i) => i.complete && i.naturalWidth > 0).length,
  );
  check(imgs >= 2, `se ven las fotos (${imgs})`);
  await shot("1-resultado");

  // 3) Tarjeta para el barbero a pantalla completa y compartir como imagen
  await clickText("Tarjeta para el barbero");
  await page.waitForSelector("[role=dialog][aria-label='Tarjeta para el barbero']");
  const big = await page.$eval("[role=dialog] h2", (h) => parseFloat(getComputedStyle(h).fontSize));
  check(big >= 28, `pantalla completa con letra grande (${big}px)`);
  await shot("2-tarjeta");
  const png = await page.evaluate(async () => {
    // Sin compartir nativo (como en un computador): debe descargar.
    navigator.canShare = undefined;
    const orig = URL.createObjectURL;
    let size = 0;
    URL.createObjectURL = (b) => ((size = b.size), orig(b));
    [...document.querySelectorAll("button")]
      .find((b) => b.textContent === "Compartir como imagen")
      .click();
    for (let i = 0; i < 50 && !size; i++) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = orig;
    return size;
  });
  check(png > 10000, `crea la imagen para compartir (${Math.round(png / 1024)} KB)`);
  await page.waitForSelector("::-p-text(Imagen guardada)", { timeout: 10000 });
  check(true, "sin compartir nativo, la descarga");
  await clickText("Cerrar");

  // 4) Segundo análisis: compara con el anterior (antes y después)
  await page.goto(`${WEB}/hair`, { waitUntil: "networkidle0" });
  check(!!(await page.$("::-p-text(Tu historial)")), "aparece el historial");
  await (await page.$("input[aria-label='De frente: elegir de la galería']")).uploadFile(face);
  const first = page.url();
  await clickText("Analizar");
  await page.waitForFunction(() => /\/hair\/[0-9a-f-]{36}$/.test(location.pathname), {
    timeout: 120000,
  });
  await page.waitForSelector("::-p-text(Antes y después)", { timeout: 30000 });
  check(page.url() !== first, "segundo análisis con antes y después");
  check(!!(await page.$("img[alt^='Antes']")), "muestra la foto de antes al lado");
  await shot("3-antes-despues");

  // 5) Borrar
  await clickText("Borrar este análisis y sus fotos");
  await clickText("Sí, borrar");
  await page.waitForFunction(() => location.pathname === "/hair", { timeout: 15000 });
  const { checks } = await call("GET", "/v1/hair");
  check(checks.length === 1, "borrar quita el análisis del historial");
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

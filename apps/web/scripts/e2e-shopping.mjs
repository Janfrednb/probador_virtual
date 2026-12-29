// Prueba de punta a punta de la Fase 5 (compras) con Chrome real (sin interfaz) y la IA real:
// armar la lista, anotar una compra y "¿Lo compro?" con una foto de prueba (sin personas).
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:shopping   (SHOTS opcional)
// Lee apps/api/.env (no imprime secretos). Usa un usuario temporal que borra al final.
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

  // Clóset: 3 de arriba, 1 de abajo (subidas por la web, confirmadas por la API sin IA).
  await page.goto(`${WEB}/closet/add?category=TOP`, { waitUntil: "networkidle0" });
  const input = await page.waitForSelector("input[type=file][multiple]");
  await input.uploadFile(...[1, 2, 3].map((n) => join(here, "fixtures", `photo${n}.jpg`)));
  await clickText("Guardar 3 en");
  await page.waitForSelector("::-p-text(3 prendas guardadas)", { timeout: 60000 });
  await page.goto(`${WEB}/closet/add?category=BOTTOM`, { waitUntil: "networkidle0" });
  const input2 = await page.waitForSelector("input[type=file][multiple]");
  await input2.uploadFile(join(here, "fixtures", "photo1.jpg"));
  await clickText("Guardar 1 en");
  await page.waitForSelector("::-p-text(Prenda guardada)", { timeout: 60000 });
  const list = (await call("GET", "/v1/garments")).garments;
  await call("POST", "/v1/garments/confirm", {
    items: list.map((g) => ({ id: g.id, category: g.category })),
  });
  await call("PATCH", "/v1/me", { monthlyBudgetCop: 200000 });

  // 1) Compras → armar la lista con la IA
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await clickText("Compras");
  await page.waitForSelector("::-p-text(Presupuesto)");
  const t0 = Date.now();
  await clickText("Armar mi lista con la IA");
  await page.waitForFunction(
    () => /Lo compré/.test(document.body.innerText) || !!document.querySelector("[role=alert]"),
    { timeout: 120000 },
  );
  const err = await page.$eval("[role=alert]", (e) => e.textContent).catch(() => null);
  if (err) throw new Error(`la lista falló: ${err}`);
  check(true, `lista armada en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const text = await page.evaluate(() => document.querySelector("main")?.innerText ?? "");
  check(/Abre \d+ pinta|Complementa \d+ pinta/.test(text), "cada idea dice cuántas pintas abre");
  const view = await call("GET", "/v1/shopping");
  check(
    view.months.every((m) => m.totalCop <= m.availableCop && m.availableCop <= 200000),
    "ningún mes pasa del presupuesto",
  );
  await shot("1-lista");

  // 2) Lo compré
  await clickText("Lo compré");
  await clickText("Listo");
  await page.waitForSelector("::-p-text(Compradas)", { timeout: 15000 });
  const after = await call("GET", "/v1/shopping");
  check(after.spentThisMonthCop > 0, `la compra descuenta del mes (${after.spentThisMonthCop})`);
  await shot("2-comprada");

  // 3) ¿Lo compro?
  await clickText("¿Lo compro?");
  const file = await page.waitForSelector("input[type=file]");
  await file.uploadFile(join(here, "fixtures", "shirt.png"));
  await page.type("input[placeholder='129.900']", "59900");
  await page.type("input[placeholder='Koaj, Zara…']", "Koaj");
  const t1 = Date.now();
  await clickText("¿La compro?");
  await page.waitForSelector("::-p-text(Siguiente paso)", { timeout: 120000 });
  check(true, `«¿Lo compro?» responde en ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  const res = await page.evaluate(() => document.querySelector("main")?.innerText ?? "");
  check(/Cómprala|Espera un descuento|No la compres/.test(res), "muestra la decisión");
  check(
    /Costo por uso/.test(res) && /Combina con/.test(res),
    "muestra costo por uso y con qué combina",
  );
  const imgOk = await page
    .waitForFunction(
      () => {
        const img = document.querySelector("main img");
        return !!img && img.complete && img.naturalWidth > 0;
      },
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false);
  check(imgOk, "se ve la foto que subió");
  await shot("3-lo-compro");
  await clickText("Agregar a mi lista");
  await page.waitForSelector("::-p-text(En tu lista de compras)", { timeout: 15000 });
  check(true, "se agrega a la lista");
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

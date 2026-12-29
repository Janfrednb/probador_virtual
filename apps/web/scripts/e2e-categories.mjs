// Prueba de punta a punta (ajustes antes de la Fase 5) con Chrome real (sin interfaz): crear
// categorías propias desde la app, subir prendas en una, verla en Mi clóset, y mover una
// "chaqueta" que quedó como pantalón (recibe código Ch). Sin IA.
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:categories   (SHOTS opcional)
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

  // 1) Crear dos categorías desde Mi clóset → "+ Nueva categoría"
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await clickText("Nueva categoría");
  await page.waitForSelector("input[placeholder='Ej. Buzos tejidos']");
  const create = async (name, hint) => {
    const el = await page.$("input[placeholder='Ej. Buzos tejidos']");
    await el.evaluate((e) => e.select());
    await el.type(name);
    await clickText(hint);
    await clickText("Crear categoría");
    await page.waitForFunction(
      (n) => [...document.querySelectorAll("main li")].some((li) => li.textContent?.includes(n)),
      { timeout: 15000 },
      name,
    );
  };
  const hints = (await call("GET", "/v1/categories")).categories;
  check(Array.isArray(hints) && hints.length === 0, "empieza sin categorías propias");
  const baseHint = async (base) =>
    page.evaluate((b) => {
      const input = document.querySelector(`input[type=radio][value=${b}]`);
      return input?.parentElement?.textContent?.trim().slice(0, 20) ?? "";
    }, base);
  await create("Buzos tejidos", await baseHint("TOP"));
  await create("Chaquetas", await baseHint("OUTERWEAR"));
  await shot("1-categorias");
  const cats = (await call("GET", "/v1/categories")).categories;
  const buzos = cats.find((c) => c.name === "Buzos tejidos");
  const chaq = cats.find((c) => c.name === "Chaquetas");
  check(buzos?.base === "TOP" && chaq?.base === "OUTERWEAR", "se crean con su tipo");

  // 2) Subir 2 fotos dentro de "Buzos tejidos"
  await page.goto(`${WEB}/closet/k/${buzos.id}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Buzos tejidos)");
  await page.goto(`${WEB}/closet/add?category=TOP&k=${buzos.id}`, { waitUntil: "networkidle0" });
  const input = await page.waitForSelector("input[type=file][multiple]");
  await input.uploadFile(...[1, 2].map((n) => join(here, "fixtures", `photo${n}.jpg`)));
  await clickText("Guardar 2 en");
  await page.waitForSelector("::-p-text(2 prendas guardadas)", { timeout: 60000 });
  // Y una "chaqueta" que quedó como pantalón
  await page.goto(`${WEB}/closet/add?category=BOTTOM`, { waitUntil: "networkidle0" });
  const input2 = await page.waitForSelector("input[type=file][multiple]");
  await input2.uploadFile(join(here, "fixtures", "photo3.jpg"));
  await clickText("Guardar 1 en");
  await page.waitForSelector("::-p-text(Prenda guardada)", { timeout: 60000 });
  const list = (await call("GET", "/v1/garments")).garments;
  await call("POST", "/v1/garments/confirm", {
    items: list.map((g) => ({ id: g.id, category: g.category })),
  });
  const inBuzos = list.filter((g) => g.customCategoryId === buzos.id);
  check(inBuzos.length === 2, "las 2 prendas quedan en «Buzos tejidos»");

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  const closetText = await page.evaluate(() => document.querySelector("main")?.innerText ?? "");
  check(
    /Buzos tejidos\s+2 prendas/.test(closetText),
    "la categoría aparece en Mi clóset con sus 2 prendas",
  );
  await shot("2-closet");

  // 3) Mover el "pantalón" a Chaquetas → código nuevo Ch1
  const jacket = (await call("GET", "/v1/garments")).garments.find((g) => g.category === "BOTTOM");
  check(jacket?.code === "P1", `la prenda empezó como pantalón (${jacket?.code})`);
  await page.goto(`${WEB}/closet/g/${jacket.id}`, { waitUntil: "networkidle0" });
  const select = await page.waitForSelector("section select");
  await select.select(`k:${chaq.id}`);
  await page.waitForSelector("::-p-text(Ch1)", { timeout: 15000 });
  const moved = await call("GET", `/v1/garments/${jacket.id}`);
  check(
    moved.category === "OUTERWEAR" && moved.customCategoryId === chaq.id && moved.code === "Ch1",
    `la chaqueta queda en Chaquetas con código Ch1 (${moved.code})`,
  );
  await shot("3-movida");

  // 4) Borrar «Chaquetas»: la prenda se queda en su tipo
  await page.goto(`${WEB}/closet/categories`, { waitUntil: "networkidle0" });
  const after = (await call("GET", "/v1/categories")).categories;
  check(after.find((c) => c.id === chaq.id)?.count === 1, "el conteo de la categoría es 1");
  await call("DELETE", `/v1/categories/${chaq.id}`);
  const kept = await call("GET", `/v1/garments/${jacket.id}`);
  check(
    kept.customCategoryId === null && kept.category === "OUTERWEAR",
    "borrar la categoría no borra la prenda",
  );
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

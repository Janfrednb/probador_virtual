// Prueba de punta a punta (pedido del 2026-12-26) con Chrome real (sin interfaz): subir prendas
// con nombre, verlo en el inventario, buscar por nombre, editarlo, y borrar prendas (una desde
// su detalle y varias con "Seleccionar"). Sin IA.
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:garment-manage   (SHOTS opcional)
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

  await page.goto(`${WEB}/closet/add?category=TOP`, { waitUntil: "networkidle0" });
  const input = await page.waitForSelector("input[type=file][multiple]");
  await input.uploadFile(...[1, 2, 3].map((n) => join(here, "fixtures", `photo${n}.jpg`)));
  await page.waitForFunction(
    () => document.querySelectorAll("input[placeholder='Nombre (opcional)']").length === 3,
  );
  const names = await page.$$("input[placeholder='Nombre (opcional)']");
  await names[0].type("Camisa de la boda");
  await names[1].type("Duplicada");
  await shot("1-subir");
  await clickText("Guardar 3 en");
  await page.waitForSelector("::-p-text(3 prendas guardadas)", { timeout: 60000 });
  check(true, "subir 3 fotos con nombre");

  // Sin IA local: se confirman por la API para que tengan código (C1..C3).
  const list = (await call("GET", "/v1/garments")).garments;
  await call("POST", "/v1/garments/confirm", {
    items: list.map((g) => ({ id: g.id, category: "TOP" })),
  });
  const byName = Object.fromEntries(list.map((g) => [g.name ?? "", g.id]));
  check(
    !!byName["Camisa de la boda"] && !!byName["Duplicada"] && list.length === 3,
    "los nombres se guardaron",
  );

  await page.goto(`${WEB}/closet/c/TOP`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Camisa de la boda)");
  check(true, "el nombre se ve en el inventario");
  await shot("2-inventario");

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await page.type("input[type=search]", "boda");
  await page.waitForSelector("::-p-text(Camisa de la boda)");
  check((await page.$$("main ul li")).length === 1, "buscar por nombre encuentra solo esa prenda");

  await page.goto(`${WEB}/closet/g/${byName["Camisa de la boda"]}`, { waitUntil: "networkidle0" });
  await clickText("Editar datos");
  const nameInput = await page.waitForSelector("input[placeholder='La camisa de la boda']");
  await nameInput.evaluate((el) => el.select());
  await page.keyboard.type("Camisa blanca de lino");
  await clickText("Guardar");
  await page.waitForSelector("::-p-text(Camisa blanca de lino)", { timeout: 15000 });
  check(true, "editar el nombre desde la prenda");

  await page.goto(`${WEB}/closet/g/${byName["Duplicada"]}`, { waitUntil: "networkidle0" });
  await clickText("Borrar esta prenda");
  await shot("3-confirmar");
  await clickText("Sí, borrar");
  await page.waitForFunction(() => location.pathname === "/closet/c/TOP", { timeout: 15000 });
  const after1 = (await call("GET", "/v1/garments")).garments;
  check(
    after1.length === 2 && !after1.some((g) => g.id === byName["Duplicada"]),
    "borrar desde la prenda (vuelve a la categoría)",
  );

  await clickText("Seleccionar");
  await page.waitForSelector("main ul li button");
  for (const c of await page.$$("main ul li button")) await c.click();
  await page.waitForSelector("::-p-text(Borrar 2 prendas)");
  await shot("4-seleccion");
  await clickText("Borrar 2 prendas");
  await clickText("Sí, borrar");
  await page.waitForSelector("::-p-text(Todavía no hay prendas en esta categoría)", {
    timeout: 15000,
  });
  check((await call("GET", "/v1/garments")).garments.length === 0, "borrar varias con Seleccionar");
  await shot("5-vacio");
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

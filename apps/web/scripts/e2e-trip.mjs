// Prueba de punta a punta de la 2.15 con Chrome real (sin interfaz): desde el clóset se planea
// un viaje de 5 días, la IA arma las pintas (llamada real, unos centavos) y se marca la maleta.
// Requiere la API en :4000 (con ANTHROPIC_API_KEY) y la web en :5173 (`vite` sirve):
//   corepack pnpm --filter @pv/api dev
//   corepack pnpm --filter @pv/web dev
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:trip   (SHOTS opcional: guarda capturas)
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

  // Usuario con consentimiento, onboarding y 6 prendas: 3 de arriba, 2 de abajo, 1 par de zapatos
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba", completeOnboarding: true });
  const cats = ["TOP", "TOP", "TOP", "BOTTOM", "BOTTOM", "SHOES"];
  const { uploads } = await call("POST", "/v1/uploads", {
    bucket: "garments",
    contentType: "image/jpeg",
    count: cats.length,
    withThumbnails: true,
  });
  await Promise.all(
    uploads.flatMap((u, i) => [
      fetch(u.signedUploadUrl, {
        method: "PUT",
        body: readFileSync(join(here, "fixtures", `photo${(i % 3) + 1}.jpg`)),
        headers: { "Content-Type": "image/jpeg" },
      }),
      fetch(u.thumb.signedUploadUrl, {
        method: "PUT",
        body: readFileSync(join(here, "fixtures", `thumb${(i % 3) + 1}.webp`)),
        headers: { "Content-Type": "image/webp" },
      }),
    ]),
  );
  const created = await call("POST", "/v1/garments", {
    items: uploads.map((u, i) => ({ photoPath: u.storagePath, category: cats[i] })),
  });
  await call("POST", "/v1/garments/confirm", {
    items: created.results.map((r) => ({ id: r.garment.id, category: r.garment.category })),
  });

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

  // Del clóset al formulario
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await clickText("¿Te vas de viaje?");
  await clickText("Planear un viaje");
  await page.waitForSelector("input[placeholder='Bogotá']");
  await page.type("input[placeholder='Bogotá']", "Bogotá");
  await clickText("Frío");
  await clickText("Con lluvia");
  const selects = await page.$$("li select");
  check(selects.length === 5, `5 días por defecto (${selects.length})`);
  await selects[1].select("CLIENTES");
  await selects[4].select("SALIDA");
  await shot("1-nuevo-viaje");
  await clickText("Armar 5 pintas");

  // Plan
  await page.waitForFunction(
    () => location.pathname.startsWith("/trips/") && !location.pathname.endsWith("/new"),
  );
  const armando = await page
    .waitForSelector("::-p-text(Armando tus pintas)", { timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  check(armando, "muestra 'Armando tus pintas…'");
  await shot("2-armando");
  await page.waitForSelector("::-p-text(Cambiar esta pinta)", { timeout: 180000 });
  await page.waitForFunction(
    () => [...document.querySelectorAll("main img")].every((i) => i.complete),
    { timeout: 20000 },
  );
  const dayCards = (await page.$$("::-p-text(Cambiar esta pinta)")).length;
  check(dayCards === 5, `5 días con pinta (${dayCards})`);
  await shot("3-pintas");

  // Maleta: marcar la primera prenda
  await clickText("Maleta");
  await page.waitForSelector("main ul li button");
  const before = await page.$eval("::-p-text(Maleta)", (b) => b.textContent);
  await (await page.$("main ul li button")).click();
  await page.waitForFunction(
    (b) => document.querySelector("main .grid button:nth-child(2)")?.textContent !== b,
    {},
    before,
  );
  const after = await page.$eval("main .grid button:nth-child(2)", (b) => b.textContent);
  check(/Maleta 1\//.test(after), `marcar empacada actualiza el contador (${before} → ${after})`);
  await new Promise((r) => setTimeout(r, 1500));
  const trips = await call("GET", "/v1/trips");
  const detail = await call("GET", `/v1/trips/${trips.trips[0].id}`);
  check(detail.packing.filter((g) => g.packed).length === 1, "el check de empacado quedó guardado");
  await shot("4-maleta");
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

// Prueba de punta a punta (pedido del 2026-12-26) con Chrome real (sin interfaz): varias fotos
// por prenda. Sube un vestido con 2 fotos extra (espalda/detalle), las ve en el detalle, vuelve
// principal una extra, quita otra y agrega una desde el detalle. Sin IA (TAG_ON_CREATE=off).
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:garment-photos   (SHOTS opcional)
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

  const fx = (n) => join(here, "fixtures", n);
  await page.goto(`${WEB}/closet/add?category=DRESS`, { waitUntil: "networkidle0" });
  const gallery = await page.waitForSelector("input[type=file][multiple]:not([capture])");
  await gallery.uploadFile(fx("photo1.jpg"));
  await clickText("+ espalda / detalle");
  // El input de extras es el último input de archivos de la página.
  const inputs = await page.$$("input[type=file]");
  await inputs[inputs.length - 1].uploadFile(fx("photo2.jpg"), fx("photo3.jpg"));
  await page.waitForFunction(
    () => document.querySelectorAll("button[aria-label='Quitar foto extra']").length === 2,
  );
  await shot("1-subir");
  await clickText("Guardar 1 en");
  await page.waitForSelector("::-p-text(Prenda guardada)", { timeout: 60000 });
  let [g] = (await call("GET", "/v1/garments")).garments;
  check(g.extraPhotoPaths.length === 2, "subir una prenda con 2 fotos extra");
  await call("POST", "/v1/garments/confirm", { items: [{ id: g.id, category: "DRESS" }] });

  await page.goto(`${WEB}/closet/c/DRESS`, { waitUntil: "networkidle0" });
  check((await page.$("::-p-text(3 fotos)")) !== null, "la grilla marca '3 fotos'");

  await page.goto(`${WEB}/closet/g/${g.id}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("button[aria-label='Foto 3']");
  check(
    (await page.$$("button[aria-label^='Foto']")).length === 3,
    "el detalle muestra las 3 fotos",
  );
  const mainBefore = (await call("GET", `/v1/garments/${g.id}`)).photoUrl.split("?")[0];
  await (await page.$("button[aria-label='Foto 2']")).click();
  await page.waitForFunction(() => {
    const img = document.querySelector("img[alt$='foto 2']");
    return img && img.complete && img.naturalWidth > 0;
  });
  await shot("2-extra");
  const extraPath = (await call("GET", `/v1/garments/${g.id}`)).extraPhotos[0].path;
  await clickText("Usar como principal");
  await page.waitForFunction(
    () =>
      !document.querySelector("img[alt$='foto 2']") &&
      document.querySelector("button[aria-label='Foto principal']"),
  );
  let d = await call("GET", `/v1/garments/${g.id}`);
  check(
    d.photoUrl.includes(extraPath.split("/").pop()) && !d.photoUrl.startsWith(mainBefore),
    "una foto extra pasa a ser la principal",
  );

  await (await page.$("button[aria-label='Foto 3']")).click();
  await clickText("Quitar esta foto");
  await page.waitForFunction(() => !document.querySelector("button[aria-label='Foto 3']"));
  d = await call("GET", `/v1/garments/${g.id}`);
  check(d.extraPhotos.length === 1, "quitar una foto extra");

  const add = await page.$("input[type=file]:not([multiple])");
  await add.uploadFile(fx("photo3.jpg"));
  await page.waitForSelector("button[aria-label='Foto 3']", { timeout: 30000 });
  d = await call("GET", `/v1/garments/${g.id}`);
  check(d.extraPhotos.length === 2, "agregar una foto desde el detalle");
  await shot("3-detalle");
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

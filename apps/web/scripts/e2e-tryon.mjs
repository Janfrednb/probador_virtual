// Prueba de punta a punta de la Fase 6 (probador con tu foto) con Chrome real (sin interfaz).
// Usa el proveedor de PRUEBA (devuelve la misma foto; no llama a fal.ai) y una figura dibujada
// como foto de cuerpo. Requiere la API en :4000 con TAG_ON_CREATE=off y TRYON_PROVIDER=fake,
// y la web en :5173.   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:tryon   (SHOTS opcional)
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

  // Clóset mínimo: 3 de arriba, 2 de abajo y 1 par de zapatos (sin IA: se confirman por la API).
  const fx = (n) => join(here, "fixtures", `photo${n}.jpg`);
  for (const [cat, n] of [
    ["TOP", 3],
    ["BOTTOM", 2],
    ["SHOES", 1],
  ]) {
    await page.goto(`${WEB}/closet/add?category=${cat}`, { waitUntil: "networkidle0" });
    const input = await page.waitForSelector("input[type=file][multiple]:not([capture])");
    await input.uploadFile(...Array.from({ length: n }, (_, i) => fx((i % 3) + 1)));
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
  const { garments } = await call("GET", "/v1/garments");
  await call("POST", "/v1/garments/confirm", {
    items: garments.map((g) => ({ id: g.id, category: g.category })),
  });

  // Foto de cuerpo: figura dibujada (no es una persona).
  const [up] = (
    await call("POST", "/v1/uploads", { bucket: "body-photos", contentType: "image/png" })
  ).uploads;
  const put = await fetch(up.signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: readFileSync(join(here, "fixtures", "outfit.png")),
  });
  check(put.ok, "foto de cuerpo subida");
  await call("POST", "/v1/body-photos", { type: "BODY_FRONT", storagePath: up.storagePath });

  // 1) Apagado por defecto; se activa en Mi estilo
  check((await call("GET", "/v1/tryon/settings")).enabled === false, "apagado por defecto");
  await page.goto(`${WEB}/me/style`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Probador con tu foto)");
  const text0 = await page.evaluate(() => document.querySelector("main")?.innerText ?? "");
  check(/fal\.ai/.test(text0), "explica a dónde va la foto antes de activarlo");
  await page.$eval("input[role=switch]", (el) => el.click());
  await page.waitForSelector("::-p-text(Máximo por día)", { timeout: 15000 });
  check((await call("GET", "/v1/tryon/settings")).enabled === true, "se activa con el interruptor");
  await shot("1-ajustes");

  // 2) El probador pregenera y la tarjeta muestra la pinta puesta
  const t0 = Date.now();
  await page.goto(`${WEB}/probador`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Puesta con IA)", { timeout: 180000 });
  check(true, `la primera tarjeta aparece puesta en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const s = await call("GET", "/v1/tryon/settings");
  check(s.usedToday >= 1 && s.usedToday <= 3, `pregenera las próximas (máx. 3): ${s.usedToday}`);
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("img")].some(
        (i) => i.src.includes("/tryon/") && i.complete && i.naturalWidth > 0,
      ),
    { timeout: 15000 },
  );
  check(true, "la imagen puesta carga desde el bucket privado");
  await shot("2-tarjeta");

  // 3) Detalle: se ve la pinta puesta
  await page.click("button[aria-label='Ver detalle']");
  await page.waitForSelector("img[alt='La pinta puesta sobre tu foto']", { timeout: 30000 });
  check(true, "el detalle muestra la pinta puesta");
  await shot("3-detalle");

  // 4) Apagarlo: el probador vuelve al collage
  await call("PATCH", "/v1/tryon/settings", { enabled: false });
  const deck = await call("GET", "/v1/matches");
  const before = s.usedToday;
  const after = (await call("GET", "/v1/tryon/settings")).usedToday;
  check(after === before && deck.cards.length > 0, "apagado no genera más imágenes");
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

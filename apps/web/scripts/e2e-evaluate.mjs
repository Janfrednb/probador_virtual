// Prueba de punta a punta de la 2.10/2.11 con Chrome real (sin interfaz): desde el clóset se
// evalúa una pinta con una foto de la galería (un maniquí dibujado, fixtures/outfit.png), se guarda
// como pinta y se registra "Me lo puse hoy". Llamada real a la IA (unos centavos).
// Requiere la API en :4000 (con ANTHROPIC_API_KEY) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:evaluate   (SHOTS opcional: guarda capturas)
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

  // Usuario con consentimiento, onboarding y 4 prendas: camiseta blanca, jean, tenis negros, chino
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba", completeOnboarding: true });
  const cats = ["TOP", "BOTTOM", "SHOES", "BOTTOM"];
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
  const tags = [
    { subcategory: "camiseta cuello redondo", primaryColor: "blanco" },
    { subcategory: "jean recto", primaryColor: "azul oscuro" },
    { subcategory: "tenis bajos", primaryColor: "negro" },
    { subcategory: "chino", primaryColor: "beige" },
  ];
  for (const [i, r] of created.results.entries())
    await call("PATCH", `/v1/garments/${r.garment.id}`, tags[i]);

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

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await clickText("¿Cómo me queda esta pinta?");
  const input = await page.waitForSelector("input[type=file]");
  await input.uploadFile(join(here, "fixtures", "outfit.png"));
  await page.waitForSelector("img[alt='Tu pinta']");
  await clickText("Casual");
  await page.type("input[placeholder='C14 P4 Z2']", "C1 P1 Z1");
  await shot("1-nueva");
  const t0 = Date.now();
  await clickText("Evaluar mi pinta");
  await page.waitForSelector("::-p-text(Lo que está bien)", { timeout: 60000 });
  const secs = (Date.now() - t0) / 1000;
  check(secs < 30, `resultado en ${secs.toFixed(1)} s (subida + IA)`);
  await page.waitForFunction(() =>
    [...document.querySelectorAll("main img")].every((i) => i.complete),
  );
  await shot("2-resultado");

  await clickText("Guardar como pinta");
  await page.waitForSelector("::-p-text(Guardada ✓)", { timeout: 15000 });
  check(true, "guardar como pinta");
  await clickText("Me lo puse hoy");
  const tw = Date.now();
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some((b) =>
        b.textContent?.startsWith("Registrado hoy"),
      ),
    { timeout: 30000 },
  );
  console.log(`  (registrar tardó ${((Date.now() - tw) / 1000).toFixed(1)} s)`);
  const list = (await call("GET", "/v1/garments")).garments;
  const details = await Promise.all(list.map((g) => call("GET", `/v1/garments/${g.id}`)));
  const worn = details.filter((g) => g.wearCount === 1).map((g) => g.code);
  check(worn.length >= 2, `me lo puse hoy: +1 uso en ${worn.join(", ")}`);
  await shot("3-registrado");

  await page.goto(`${WEB}/evaluate`, { waitUntil: "networkidle0" });
  check(
    (await page.$("::-p-text(Evaluaciones anteriores)")) !== null,
    "la evaluación aparece en el historial",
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

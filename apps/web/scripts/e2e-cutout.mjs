// Prueba de punta a punta de la 2.6 con Chrome real (sin interfaz): el recorte sin fondo se
// hace EN EL NAVEGADOR (RMBG-1.4 + onnxruntime-web en un worker; baja el modelo de Hugging Face
// la primera vez). Recorta una prenda desde su detalle y otra desde "Quitar fondos", revisa la
// transparencia y quita un recorte. Sin IA de pago.
// Requiere la API en :4000 y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:cutout   (SHOTS opcional: guarda capturas)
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

  // Usuario con 2 camisetas dibujadas sobre un piso de madera
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba", completeOnboarding: true });
  const { uploads } = await call("POST", "/v1/uploads", {
    bucket: "garments",
    contentType: "image/png",
    count: 2,
  });
  for (const u of uploads)
    await fetch(u.signedUploadUrl, {
      method: "PUT",
      body: readFileSync(join(here, "fixtures", "shirt.png")),
      headers: { "Content-Type": "image/png" },
    });
  const created = await call("POST", "/v1/garments", {
    items: uploads.map((u) => ({ photoPath: u.storagePath, category: "TOP" })),
  });
  await call("POST", "/v1/garments/confirm", {
    items: created.results.map((r) => ({ id: r.garment.id, category: "TOP" })),
  });
  const [g1, g2] = created.results.map((r) => r.garment.id);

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

  // Alfa de un punto de la imagen (0-1 en x/y), leído con canvas en la página.
  const alphaAt = (url, pts) =>
    page.evaluate(
      async (url, pts) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = url;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const x = c.getContext("2d");
        x.drawImage(img, 0, 0);
        return pts.map(
          ([u, v]) =>
            x.getImageData(Math.floor(u * (c.width - 1)), Math.floor(v * (c.height - 1)), 1, 1)
              .data[3],
        );
      },
      url,
      pts,
    );

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  check(
    (await page.$("::-p-text(Quitar el fondo a 2 prendas)")) !== null,
    "el clóset ofrece quitar fondos (2)",
  );

  await page.goto(`${WEB}/closet/g/${g1}`, { waitUntil: "networkidle0" });
  let t0 = Date.now();
  await clickText("Quitar el fondo");
  await page.waitForSelector("::-p-text(Quitar el recorte)", { timeout: 240000 });
  check(
    true,
    `recorte desde la prenda en ${((Date.now() - t0) / 1000).toFixed(1)} s (incluye bajar el modelo)`,
  );
  await shot("1-prenda");
  const d1 = await call("GET", `/v1/garments/${g1}`);
  check(d1.cutoutStatus === "READY" && !!d1.cutoutUrl, "queda registrado (READY con URL)");
  // Recortado a la prenda: la esquina (fondo) es transparente y el centro (camiseta) opaco.
  const [corner, center, ...bg] = await alphaAt(d1.cutoutUrl, [
    [0.01, 0.99],
    [0.5, 0.6],
    // Piso a los lados del cuerpo, bajo las mangas, y el hueco del cuello.
    [0.05, 0.9],
    [0.95, 0.9],
    [0.5, 0.03],
  ]);
  console.log(`  alfa del piso: ${bg.join(", ")}`);
  check(
    corner < 20 && center > 235 && bg.every((a) => a < 40),
    // (un dibujo plano sobre blanco confunde al modelo; con textura se comporta como con fotos)
    `transparencia correcta (esquina ${corner}, centro ${center})`,
  );

  await page.goto(`${WEB}/closet/cutouts`, { waitUntil: "networkidle0" });
  t0 = Date.now();
  await clickText("Quitar el fondo a 1 prenda");
  await page.waitForSelector("main li img", { timeout: 120000 });
  await page.waitForSelector("::-p-text(Todas tus prendas ya tienen su recorte)", {
    timeout: 15000,
  });
  await page.waitForFunction(() =>
    [...document.querySelectorAll("main img")].every((i) => i.complete),
  );
  check(true, `recorte en lote en ${((Date.now() - t0) / 1000).toFixed(1)} s (modelo ya en caché)`);
  await shot("2-lote");
  check(
    (await call("GET", `/v1/garments/${g2}`)).cutoutStatus === "READY",
    "la segunda prenda también",
  );

  await page.goto(`${WEB}/closet/g/${g1}`, { waitUntil: "networkidle0" });
  await clickText("Quitar el recorte");
  await page.waitForSelector("::-p-text(Quitar el fondo)", { timeout: 15000 });
  const d1b = await call("GET", `/v1/garments/${g1}`);
  check(
    !d1b.cutoutUrl && d1b.cutoutStatus === "ERROR",
    "quitar el recorte vuelve a la foto original",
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

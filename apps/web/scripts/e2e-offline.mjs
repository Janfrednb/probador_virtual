// Prueba de punta a punta de la 1.15 con Chrome real (sin interfaz):
// instalable + abre sin red (y con el token vencido) mostrando el inventario y sus fotos desde el caché.
// Requiere la API en :4000 y la web COMPILADA en :5173 (el SW no corre en `vite dev`):
//   corepack pnpm --filter @pv/web build && corepack pnpm --filter @pv/web exec vite preview --port 5173
//   corepack pnpm --filter @pv/api dev
//   corepack pnpm --filter @pv/web e2e:offline
// Lee apps/api/.env (no imprime secretos). Usa un usuario temporal que borra al final.
// CHROME_PATH, API_URL y WEB_URL se pueden cambiar por variables de entorno.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

  // Usuario con consentimiento, onboarding y 3 prendas con miniatura
  await call("POST", "/v1/me/consent", { service: true });
  await call("PATCH", "/v1/me", { displayName: "Prueba", completeOnboarding: true });
  const { uploads } = await call("POST", "/v1/uploads", {
    bucket: "garments",
    contentType: "image/jpeg",
    count: 3,
    withThumbnails: true,
  });
  await Promise.all(
    uploads.flatMap((u, i) => [
      fetch(u.signedUploadUrl, {
        method: "PUT",
        body: readFileSync(join(here, "fixtures", `photo${i + 1}.jpg`)),
        headers: { "Content-Type": "image/jpeg" },
      }),
      fetch(u.thumb.signedUploadUrl, {
        method: "PUT",
        body: readFileSync(join(here, "fixtures", `thumb${i + 1}.webp`)),
        headers: { "Content-Type": "image/webp" },
      }),
    ]),
  );
  const created = await call("POST", "/v1/garments", {
    items: uploads.map((u) => ({ photoPath: u.storagePath, category: "TOP" })),
  });
  // 2.5: nacen sin código hasta confirmar la categoría (la IA no corre en esta prueba).
  await call("POST", "/v1/garments/confirm", {
    items: created.results.map((r) => ({ id: r.garment.id, category: "TOP" })),
  });

  browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-first-run"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const storageKey = `sb-${new URL(SB).hostname.split(".")[0]}-auth-token`;

  // Instalable (lo que Chrome en Android exige para ofrecer "Instalar")
  await page.goto(WEB, { waitUntil: "networkidle0" });
  const cdp = await page.createCDPSession();
  const { installabilityErrors: errors } = await cdp.send("Page.getInstallabilityErrors");
  check(
    errors.length === 0,
    `Chrome la considera instalable${errors.length ? ` → ${errors.map((e) => e.errorId).join(", ")}` : ""}`,
  );
  const manifest = await cdp.send("Page.getAppManifest");
  check(
    !manifest.errors?.length && /pwa-512/.test(manifest.data ?? ""),
    "manifest sin errores, con íconos PNG",
  );
  const apple = await page.$eval('link[rel="apple-touch-icon"]', (l) => l.href);
  check((await fetch(apple)).headers.get("content-type")?.includes("png"), "ícono de iOS en PNG");

  // Iniciar sesión (sesión real puesta donde la guarda supabase-js) y cargar el clóset en línea
  await page.evaluate((k, s) => localStorage.setItem(k, JSON.stringify(s)), storageKey, session);
  await page.goto(`${WEB}/closet/c/TOP`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 15000 });
  // Recargar ya controlada por el SW: las fotos pasan por él y quedan guardadas
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("main img")].filter((i) => i.complete && i.naturalWidth > 0)
        .length >= 3,
    {
      timeout: 20000,
    },
  );
  const online = await page.evaluate(() => document.body.innerText);
  check(
    ["C1", "C2", "C3"].every((c) => online.includes(c)),
    "en línea: el clóset muestra C1, C2 y C3",
  );
  await new Promise((r) => setTimeout(r, 2000)); // el caché de datos se escribe con 1 s de retraso
  const cached = await page.evaluate(async () => ({
    thumbs: (await (await caches.open("garment-thumbs")).keys()).map((r) => r.url),
    idb: await new Promise((res) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => {
        const g = req.result.transaction("keyval").objectStore("keyval").get("pv-query-cache");
        g.onsuccess = () => res(typeof g.result === "string" ? g.result.length : 0);
      };
      req.onerror = () => res(0);
    }),
  }));
  check(
    cached.thumbs.length === 3 && cached.thumbs.every((u) => !u.includes("token=")),
    `3 miniaturas en caché, guardadas sin el token firmado`,
  );
  check(cached.idb > 0 && cached.idb, `inventario guardado en IndexedDB (${cached.idb} bytes)`);
  const bodyCached = await page.evaluate(async () =>
    (await caches.keys()).filter((n) => /body/i.test(n)),
  );
  check(bodyCached.length === 0, "no hay caché de fotos de cuerpo");

  // Sin red: página y service worker; además el token de acceso vencido (peor caso real tras >1 h)
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    s.expires_at = Math.floor(Date.now() / 1000) - 3600;
    localStorage.setItem(k, JSON.stringify(s));
  }, storageKey);
  await page.setOfflineMode(true);
  const swTarget = await browser.waitForTarget((t) => t.type() === "service_worker");
  const swCdp = await swTarget.createCDPSession();
  await swCdp.send("Network.enable");
  await swCdp.send("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  const apiCalls = [];
  page.on("request", (r) => r.url().startsWith(API) && apiCalls.push(r.url()));

  for (const path of ["/closet", "/closet/c/TOP"]) {
    await page.goto(`${WEB}${path}`, { waitUntil: "load" });
    await page
      .waitForFunction(
        () =>
          /C1|Sin conexión/.test(document.body.innerText) &&
          !/Cargando…$/.test(document.body.innerText.trim()),
        {
          timeout: 15000,
        },
      )
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
  }
  const text = await page.evaluate(() => document.body.innerText);
  console.log(
    `  (sin red: navigator.onLine = ${await page.evaluate(() => navigator.onLine)}; pantalla: "${text.slice(0, 80).replace(/\n/g, " | ")}")`,
  );
  const imgs = await page.evaluate(() =>
    [...document.querySelectorAll("main img")].map((i) => i.complete && i.naturalWidth > 0),
  );
  check(!/Entrar|enlace/i.test(text) || /C1/.test(text), "sin red no manda al login");
  check(text.includes("Sin conexión"), "muestra el aviso de sin conexión");
  check(
    ["C1", "C2", "C3"].every((c) => text.includes(c)),
    "sin red: el clóset muestra C1, C2 y C3 desde el caché",
  );
  check(
    imgs.length === 3 && imgs.every(Boolean),
    `sin red: las ${imgs.length} fotos cargan desde el caché`,
  );

  // Volver a la red: se renueva la sesión y todo sigue funcionando
  await page.setOfflineMode(false);
  await swCdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.reload({ waitUntil: "networkidle0" });
  const back = await page.evaluate(() => document.body.innerText);
  check(
    !back.includes("Sin conexión") && back.includes("C1"),
    "con red otra vez: sin aviso y con el clóset",
  );

  // Cerrar sesión borra lo guardado en el equipo
  await page.goto(`${WEB}/me`, { waitUntil: "networkidle0" });
  const [logout] = await page.$$("xpath/.//button[contains(., 'Cerrar sesión')]");
  console.log(`  (botón cerrar sesión: ${logout ? "encontrado" : "NO encontrado"})`);
  await logout.click();
  await new Promise((r) => setTimeout(r, 2000));
  const after = await page.evaluate(async () => ({
    caches: (
      await Promise.all(["garment-thumbs", "garment-photos"].map((n) => caches.has(n)))
    ).some(Boolean),
    idb: await new Promise((res) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => {
        const g = req.result.transaction("keyval").objectStore("keyval").get("pv-query-cache");
        g.onsuccess = () => res(g.result ? 1 : 0);
      };
    }),
  }));
  console.log(
    `  (tras cerrar sesión: cachés ${after.caches}, idb ${after.idb}; pantalla: "${(await page.evaluate(() => document.body.innerText)).slice(0, 60).replace(/\n/g, " | ")}")`,
  );
  check(!after.caches && !after.idb, "cerrar sesión borra las fotos y el inventario guardados");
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

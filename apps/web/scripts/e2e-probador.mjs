// Prueba de punta a punta de la Fase 3 con Chrome real (sin interfaz) y la IA real (centavos):
// el probador arma pintas con un clóset de prueba; me gusta (botón), deshacer, no me gusta
// (arrastrando), me gusta (teclado), detalle, "Me gustaron" y el plan semanal.
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:probador   (SHOTS opcional)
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
  if (process.env.TRACE) {
    page.on("request", (r) => {
      if (/matches\/(swipe|undo)/.test(r.url()))
        console.log(
          `  → ${r.url().split("/v1/")[1]} ${r.postData() ?? ""} @${Date.now() % 100000}`,
        );
    });
    page.on("response", (r) => {
      if (/matches\/(swipe|undo)/.test(r.url()))
        void r.text().then(
          (t) =>
            console.log(
              `  ← ${r.url().split("/v1/")[1]} ${r.status()} ${t.slice(0, 80)} @${Date.now() % 100000}`,
            ),
          () => {},
        );
    });
  }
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

  // Clóset mínimo: 3 de arriba, 2 de abajo y 1 par de zapatos.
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
  check(
    (await call("GET", "/v1/garments")).garments.filter((g) => g.status === "ACTIVE").length === 6,
    "clóset de prueba con 6 prendas activas",
  );

  const until = async (fn, ms = 10000) => {
    let v;
    for (let t = 0; t < ms; t += 400) {
      v = await fn();
      if (v.ok) return v;
      await new Promise((r) => setTimeout(r, 400));
    }
    return v;
  };
  const likedN = async () => (await call("GET", "/v1/matches/liked")).outfits.length;

  // ── Probador ──
  await page.goto(`${WEB}/probador`, { waitUntil: "networkidle0" });
  const t0 = Date.now();
  await page.waitForSelector("[role=group][aria-label^='Pinta:']", { timeout: 150000 });
  console.log(`  primera tarjeta en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await new Promise((r) => setTimeout(r, 800));
  await shot("1-probador");
  const topLabel = () =>
    page.$eval("[role=group][aria-label^='Pinta:']", (el) => el.getAttribute("aria-label"));
  const first = await topLabel();
  check(!!first, `el probador muestra una pinta (${first})`);

  await (await page.$("button[aria-label='Me gusta']")).click();
  await page.waitForSelector("::-p-text(Guardada en Me gustaron)");
  // Deshacer de una (antes de que el voto llegue a la API): no debe quedar guardada.
  await clickText("Deshacer");

  await page.waitForFunction(
    (l) =>
      document.querySelector("[role=group][aria-label^='Pinta:']")?.getAttribute("aria-label") ===
      l,
    {},
    first,
  );
  const undone = await until(async () => {
    const st = await call("GET", "/v1/matches/stats");
    const n = await likedN();
    return { ok: n === 0 && st.total === 0, n, total: st.total };
  }, 4000);
  check(
    undone.ok,
    `deshacer al instante devuelve la tarjeta (guardadas ${undone.n}, votos ${undone.total})`,
  );

  await (await page.$("button[aria-label='Me gusta']")).click();
  await page.waitForSelector("::-p-text(Guardada en Me gustaron)");
  check((await until(async () => ({ ok: (await likedN()) === 1 }))).ok, "♥ guarda la pinta");
  await clickText("Deshacer");
  check(
    (await until(async () => ({ ok: (await likedN()) === 0 }))).ok,
    "deshacer después de guardada la quita",
  );
  await page.waitForFunction(
    (l) =>
      document.querySelector("[role=group][aria-label^='Pinta:']")?.getAttribute("aria-label") ===
      l,
    {},
    first,
  );

  // Arrastrar a la izquierda = no me gusta
  const box = await (await page.$("[role=group][aria-label^='Pinta:']")).boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(cx - i * 25, cy, { steps: 2 });
  await page.mouse.up();
  await page.waitForSelector("::-p-text(Descartada)");
  let stats = await until(async () => {
    const st = await call("GET", "/v1/matches/stats");
    return { ...st, ok: st.total === 1 && st.likes === 0 };
  });
  check(
    stats.total === 1 && stats.likes === 0,
    `arrastrar a la izquierda = no me gusta (total ${stats.total}, likes ${stats.likes})`,
  );
  check((await topLabel()) !== first, "sale la siguiente pinta");

  // Teclado: → = me gusta
  await page.keyboard.press("ArrowRight");
  await page.waitForSelector("::-p-text(Guardada en Me gustaron)");
  stats = await until(async () => {
    const st = await call("GET", "/v1/matches/stats");
    return { ...st, ok: st.total === 2 };
  });
  check(stats.total === 2 && stats.likes === 1, "flecha derecha = me gusta");

  await (await page.$("button[aria-label='Ver detalle']")).click();
  await page.waitForSelector("[role=dialog][aria-label='Detalle de la pinta']");
  await shot("2-detalle");
  await clickText("Cerrar");

  await page.goto(`${WEB}/probador/likes`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Quitar de las que me gustaron)");
  check(
    (await page.$$("::-p-text(Quitar de las que me gustaron)")).length === 1,
    "Me gustaron muestra la pinta guardada",
  );

  // ── Plan semanal ──
  await page.goto(`${WEB}/week`, { waitUntil: "networkidle0" });
  await clickText("La próxima");
  await clickText("Armar mi semana");
  await page.waitForSelector("::-p-text(Cambiar esta pinta)", { timeout: 180000 });
  const imgsOk = await page
    .waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll("main li img")];
        return imgs.length >= 15 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      },
      { timeout: 20000 },
    )
    .then(
      () => true,
      () => false,
    );
  check(imgsOk, "la semana muestra las fotos de las prendas");
  await shot("3-semana");
  const n = (await page.$$("::-p-text(Cambiar esta pinta)")).length;
  check(n >= 5, `la semana sale con una pinta por día con ocasión (${n})`);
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

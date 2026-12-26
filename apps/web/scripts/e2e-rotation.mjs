// Prueba de punta a punta de la Fase 4 con Chrome real (sin interfaz), sin IA:
// registrar lo de hoy tocando prendas (y medir que tome < 10 s), deshacer, aviso en Mi clóset,
// alertas de prendas olvidadas (pausar, vender), "Salir de la ropa" y estadísticas.
// Requiere la API en :4000 (con TAG_ON_CREATE=off) y la web en :5173.
//   SHOTS=carpeta corepack pnpm --filter @pv/web e2e:rotation   (SHOTS opcional)
// Lee apps/api/.env (no imprime secretos). Usa un usuario temporal que borra al final.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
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
  // ── Hoy ──
  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(¿Qué te pusiste hoy?)");
  await clickText("¿Qué te pusiste hoy?");
  await page.waitForSelector("::-p-text(Elegir las prendas)");
  const t0 = Date.now();
  await clickText("Elegir las prendas");
  await (await page.waitForSelector("button[aria-label^='C1']")).click();
  await (await page.waitForSelector("button[aria-label^='P1']")).click();
  await (await page.waitForSelector("button[aria-label^='Z1']")).click();
  await clickText("Registrar (3)");
  await page.waitForSelector("::-p-text(quedó registrada)", { timeout: 15000 });
  const secs = (Date.now() - t0) / 1000;
  check(secs < 10, `registrar el día toma ${secs.toFixed(1)} s (< 10 s)`);
  await page.waitForSelector("::-p-text(Registrado)");
  await shot("1-hoy");
  const c1 = (await call("GET", "/v1/garments")).garments.find((g) => g.code === "C1");
  const det = await call("GET", `/v1/garments/${c1.id}`);
  check(det.wearCount === 1 && !!det.lastWornAt, "la prenda suma un uso");

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  check(
    !!(await page.$("::-p-text(Hoy ya quedó registrado)")),
    "Mi clóset muestra que hoy ya se registró",
  );

  // Repetir con un toque: aparece en "Repetir una reciente" solo si es de otro día; aquí Quitar.
  await page.goto(`${WEB}/today`, { waitUntil: "networkidle0" });
  await clickText("Quitar");
  const back = await until(async () => {
    const d = await call("GET", `/v1/garments/${c1.id}`);
    return { ok: d.wearCount === 0, d };
  });
  check(back.ok, "Quitar deshace el registro");
  // Registrar ayer
  await clickText("Ayer");
  await clickText("Elegir las prendas");
  await (await page.waitForSelector("button[aria-label^='C2']")).click();
  await clickText("Registrar (1)");
  await page.waitForSelector("::-p-text(quedó registrada)", { timeout: 15000 });
  check(true, "registrar ayer");

  // ── Prendas olvidadas: envejecer el clóset en la base (prueba) ──
  const me = await call("GET", "/v1/me");
  execFileSync(
    "corepack",
    [
      "pnpm",
      "exec",
      "tsx",
      "--env-file-if-exists=.env",
      "scripts/e2e-age.ts",
      me.id,
      "C3=120",
      "P2=45",
    ],
    { cwd: join(here, "../../api"), stdio: "ignore", shell: true },
  );

  await page.goto(`${WEB}/closet`, { waitUntil: "networkidle0" });
  const banner = await page
    .waitForSelector("::-p-text(prendas sin usar hace rato)", { timeout: 15000 })
    .then(
      () => true,
      () => false,
    );
  check(banner, "al abrir la app avisa de las prendas sin usar");
  await shot("2-closet");
  await clickText("prendas sin usar hace rato");
  await page.waitForSelector("::-p-text(Lleva 3 meses)");
  const thumbs = await page
    .waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll("main li img")];
        return imgs.length >= 2 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      },
      { timeout: 15000 },
    )
    .then(
      () => true,
      () => false,
    );
  check(thumbs, "las prendas olvidadas muestran su foto");
  check(
    !!(await page.$("::-p-text(Sin usar hace 45 días)")) || !!(await page.$("::-p-text(45 días)")),
    "muestra los días sin uso",
  );
  await shot("3-olvidadas");
  const cards = async () => (await page.$$("main li")).length;
  const before = await cards();
  await clickText("Recordar en 30 días");
  await until(async () => ({ ok: (await cards()) === before - 1 }), 5000);
  check((await cards()) === before - 1, "pausar 30 días la quita de la lista");
  await clickText("Vender");
  await until(async () => ({ ok: (await cards()) === 0 }), 5000);
  check((await call("GET", "/v1/rotation")).alerts.length === 0, "no quedan alertas abiertas");

  await clickText("Salir de la ropa");
  const out = await page.waitForSelector("::-p-text(Para vender (1))", { timeout: 10000 }).then(
    () => true,
    () => false,
  );
  check(out, "«Salir de la ropa» muestra la prenda para vender");
  check(!!(await page.$("::-p-text(Escribir anuncio (IA))")), "ofrece escribir el anuncio");
  await shot("4-salir");

  // ── Estadísticas ──
  await page.goto(`${WEB}/stats`, { waitUntil: "networkidle0" });
  await page.waitForSelector("::-p-text(Las que más usas)");
  check(!!(await page.$("::-p-text(1 vez)")), "estadísticas: la usada aparece en más usadas");
  check(
    !!(await page.$("::-p-text(Huérfanas)")) && !!(await page.$("::-p-text(Nunca registradas)")),
    "estadísticas: huérfanas y nunca registradas",
  );
  await shot("5-stats");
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

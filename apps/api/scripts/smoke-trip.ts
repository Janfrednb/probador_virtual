/**
 * Criterio de la 2.15 con la IA real y un clóset inventado (usuario temporal, se borra al final):
 * - el plan de 5 días sale con 5 pintas distintas y solo códigos del clóset;
 * - un segundo viaje no repite ninguna pinta del primero;
 * - cambiar la pinta de un día da una nueva que no repite otra del viaje.
 * Hace 3–5 llamadas a Claude (unos centavos de dólar).
 *
 *   corepack pnpm --filter @pv/api smoke:trip
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { createJobHandlers } from "../src/modules/jobs/handlers.ts";
import { startWorker } from "../src/modules/jobs/queue.ts";
import { createTrip, getTrip, swapDay } from "../src/modules/trips/service.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});

let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

// Clóset de oficina inventado: 8 blusas, 5 pantalones/faldas, 2 vestidos, 2 blazers, 3 zapatos.
const closet: [GarmentCategory, string, string, string, number][] = [
  ["TOP", "C", "blusa de seda", "blanco", 4],
  ["TOP", "C", "blusa manga larga", "azul cielo", 4],
  ["TOP", "C", "camisa clásica", "rosa palo", 4],
  ["TOP", "C", "suéter delgado", "camel", 3],
  ["TOP", "C", "top de punto", "negro", 3],
  ["TOP", "C", "blusa cuello bebé", "verde salvia", 3],
  ["TOP", "C", "camiseta básica", "blanco", 2],
  ["TOP", "C", "blusa estampada pequeña", "azul marino", 3],
  ["BOTTOM", "P", "pantalón sastre", "negro", 4],
  ["BOTTOM", "P", "pantalón sastre", "beige", 4],
  ["BOTTOM", "P", "falda midi", "camel", 4],
  ["BOTTOM", "P", "jean recto", "azul oscuro", 2],
  ["BOTTOM", "P", "pantalón ancho", "gris", 3],
  ["DRESS", "V", "vestido camisero", "azul marino", 4],
  ["DRESS", "V", "vestido midi", "negro", 5],
  ["OUTERWEAR", "Ch", "blazer", "negro", 5],
  ["OUTERWEAR", "Ch", "gabardina", "beige", 4],
  ["SHOES", "Z", "mocasines", "negro", 4],
  ["SHOES", "Z", "tacón bajo", "nude", 5],
  ["SHOES", "Z", "tenis blancos", "blanco", 1],
];

const user = await db.user.create({
  data: { authId: `smoke-trip-${randomUUID()}`, city: "Bogotá", country: "CO" },
});
const worker = startWorker(db, {
  handlers: createJobHandlers({ db, storage }),
  pollMs: 500,
  log: () => undefined,
});

/** Espera a que el plan del viaje termine (o falle). */
async function waitPlan(tripId: string) {
  for (let i = 0; i < 240; i++) {
    const t = await db.trip.findUniqueOrThrow({ where: { id: tripId } });
    if (t.planStatus === "READY" || t.planStatus === "ERROR") return t;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("el plan no terminó en 4 minutos");
}

async function waitJob(jobId: string) {
  for (let i = 0; i < 240; i++) {
    const j = await db.job.findUniqueOrThrow({ where: { id: jobId } });
    if (j.status === "READY" || j.status === "ERROR") return j;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("el cambio no terminó en 4 minutos");
}

const workWeek = ["OFICINA", "CLIENTES", "OFICINA", "CLIENTES", "SALIDA"];
const t0 = Date.now();

try {
  const n: Record<string, number> = {};
  for (const [category, prefix, subcategory, primaryColor, formality] of closet) {
    n[prefix] = (n[prefix] ?? 0) + 1;
    await db.garment.create({
      data: {
        userId: user.id,
        code: `${prefix}${n[prefix]}`,
        category,
        subcategory,
        primaryColor,
        formality,
        pattern: subcategory.includes("estampada") ? "estampado pequeño" : "liso",
        seasons: ["templado", "frío"],
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
  }

  // ── Viaje 1 ──
  const trip1 = await createTrip(db, user.id, {
    destination: "Bogotá",
    startDate: "2027-01-11",
    climate: "FRIO",
    rain: true,
    days: workWeek,
    notes: "Semana de auditoría con clientes",
  });
  const p1 = await waitPlan(trip1.id);
  console.log(`  plan 1 en ${Math.round((Date.now() - t0) / 1000)} s`);
  check(p1.planStatus === "READY", `plan 1 listo (${p1.planStatus} ${p1.planError ?? ""})`);
  const d1 = await getTrip(db, storage, user.id, trip1.id);
  const sig1 = d1.days.map((d) => d.outfit?.signature ?? "");
  for (const d of d1.days)
    console.log(`  día ${d.dayIndex} ${d.occasion}: ${d.outfit?.signature} — ${d.why}`);
  console.log(`  maleta: ${d1.packing.map((g) => g.code).join(", ")} · ${d1.planNote}`);
  check(sig1.every(Boolean) && new Set(sig1).size === 5, "5 pintas, todas distintas");
  check(
    d1.packing.length < 5 * 3,
    `la maleta reusa prendas: ${d1.packing.length} prendas para 5 días`,
  );

  // ── Viaje 2: no repite ninguna pinta del 1 ──
  const trip2 = await createTrip(db, user.id, {
    destination: "Cali",
    startDate: "2027-01-25",
    climate: "FRIO",
    rain: true,
    days: workWeek,
  });
  const p2 = await waitPlan(trip2.id);
  check(p2.planStatus === "READY", `plan 2 listo (${p2.planStatus})`);
  const d2 = await getTrip(db, storage, user.id, trip2.id);
  const sig2 = d2.days.map((d) => d.outfit?.signature ?? "");
  console.log(`  viaje 2: ${sig2.join(" · ")}`);
  check(
    sig2.every((s) => s && !sig1.includes(s)) && new Set(sig2).size === 5,
    "el viaje 2 tiene 5 pintas distintas y ninguna del viaje 1",
  );

  // ── Cambiar la pinta del día 2 del viaje 2 ──
  const { jobId } = await swapDay(db, user.id, trip2.id, "2");
  const job = await waitJob(jobId);
  const d2b = await getTrip(db, storage, user.id, trip2.id);
  const sig2b = d2b.days.map((d) => d.outfit?.signature ?? "");
  console.log(`  día 2: ${sig2[1]} → ${sig2b[1]}`);
  check(job.status === "READY", `cambio de pinta terminó (${job.status} ${job.lastError ?? ""})`);
  check(
    sig2b[1] !== sig2[1] &&
      new Set(sig2b).size === 5 &&
      !sig1.includes(sig2b[1]!) &&
      sig2b.filter((_, i) => i !== 1).join() === sig2.filter((_, i) => i !== 1).join(),
    "nueva pinta del día 2, sin repetir; los otros días no cambian",
  );

  const logs = await db.aiCallLog.findMany({ where: { userId: user.id, task: "plan_trip" } });
  const cost = logs.reduce(
    (s, r) =>
      s +
      (r.inputTokens * 4 + r.cacheWriteTokens * 5 + r.cacheReadTokens * 0.2 + r.outputTokens * 20) /
        1e6,
    0,
  );
  console.log(
    `  ${logs.length} llamadas, caché leído ${logs.map((l) => l.cacheReadTokens).join("/")}, ~USD ${cost.toFixed(3)}`,
  );
} finally {
  await worker.stop();
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } }); // viajes, pintas, prendas y trabajos en cascada
  await db.$disconnect();
}

if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: plan de viaje, sin repetir entre viajes, y cambio de una pinta");

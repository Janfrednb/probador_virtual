/**
 * Fase 4 (uso y rotación) contra la base real, con un clóset inventado (usuario temporal, se borra):
 * - registrar prendas sueltas suma un uso por día (no dos) y guarda la pinta;
 * - deshacer recalcula usos y último uso;
 * - alertas de 30 y 90 días, escalada, pausa, "la pruebo" y cierre al usarla;
 * - estadísticas (más usadas, huérfanas, nunca usadas, costo por uso);
 * - análisis de prenda olvidada con la IA real sobre una camisa DIBUJADA (1 llamada, centavos).
 *
 *   corepack pnpm --filter @pv/api smoke:rotation
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { colombiaToday } from "../src/modules/outfits/outfits.ts";
import { actOnAlert, listAlerts, refreshAlerts } from "../src/modules/rotation/alerts.ts";
import { analyzeGarment } from "../src/modules/rotation/analyze.ts";
import { closetStats } from "../src/modules/rotation/stats.ts";
import { checkIn, deleteWear, todayView } from "../src/modules/rotation/wear.ts";
import { shirtPng } from "./lib/shirtPng.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
};
const DAY = 86_400_000;
const now = new Date();
const ago = (d: number) => new Date(now.getTime() - d * DAY);

// [categoría, código, subcategoría, color, días desde el último uso (null = nunca), precio]
const closet: [GarmentCategory, string, string, string, number | null, number | null][] = [
  ["TOP", "C1", "camisa oxford", "blanco", 3, 120000],
  ["TOP", "C2", "camiseta básica", "negro", 40, 40000],
  ["TOP", "C3", "camisa de lino", "verde oliva", 100, 150000],
  ["BOTTOM", "P1", "jean recto", "azul oscuro", 3, 180000],
  ["BOTTOM", "P2", "chino", "beige", null, null],
  ["SHOES", "Z1", "tenis blancos", "blanco", 3, null],
];

const user = await db.user.create({
  data: { authId: `smoke-rotation-${randomUUID()}`, onboardedAt: now },
});
const shirtPath = `garments/${user.id}/${randomUUID()}.png`;

try {
  const ids: Record<string, string> = {};
  for (const [category, code, subcategory, primaryColor, idle, priceCop] of closet) {
    const g = await db.garment.create({
      data: {
        userId: user.id,
        code,
        category,
        subcategory,
        primaryColor,
        formality: 3,
        pattern: "liso",
        seasons: ["templado"],
        photoPath: code === "C3" ? shirtPath : `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
        priceCop,
        size: "M",
        wearCount: idle == null ? 0 : 2,
        lastWornAt: idle == null ? null : ago(idle),
        createdAt: ago(150),
        statusChangedAt: ago(150),
      },
    });
    ids[code] = g.id;
  }

  // ── Alertas ──
  await refreshAlerts(db, user.id, now);
  const first = await listAlerts(db, storage, user.id);
  const kinds = Object.fromEntries(first.alerts.map((a) => [a.garment.code, a.type]));
  console.log("  alertas:", kinds);
  check(kinds.C2 === "ROTATE_30D", "40 días sin usar → alerta de 30");
  check(kinds.C3 === "DECIDE_90D" && kinds.P2 === "DECIDE_90D", "100 días o nunca → decidir (90)");
  check(!kinds.C1 && !kinds.P1, "las que se usan no tienen alerta");
  await refreshAlerts(db, user.id, now);
  check(
    (await db.alert.count({ where: { userId: user.id, status: "OPEN" } })) === first.alerts.length,
    "revisar dos veces no duplica alertas",
  );

  // ── Registrar sueltas: C2 + P2 + Z1 forma pinta ──
  const r1 = await checkIn(db, user.id, { garmentIds: [ids.C2, ids.P2, ids.Z1] });
  check(!!r1.outfitId && r1.counted, "registrar prendas sueltas guarda la pinta");
  const c2 = await db.garment.findUniqueOrThrow({ where: { id: ids.C2! } });
  check(
    c2.wearCount === 3 && c2.lastWornAt?.getTime() === colombiaToday().getTime(),
    "suma un uso con fecha de hoy",
  );
  const r2 = await checkIn(db, user.id, { garmentIds: [ids.C2, ids.P1] });
  const c2b = await db.garment.findUniqueOrThrow({ where: { id: ids.C2! } });
  check(c2b.wearCount === 3, "la misma prenda dos veces el mismo día cuenta una vez");
  const again = await checkIn(db, user.id, { outfitId: r1.outfitId! });
  check(!again.counted, "repetir la misma pinta hoy no suma");
  const open = await db.alert.findMany({ where: { userId: user.id, status: "OPEN" } });
  check(
    !open.some((a) => a.garmentId === ids.C2 || a.garmentId === ids.P2),
    "usarla cierra su alerta",
  );
  const view = await todayView(db, storage, user.id);
  check(view.logs.filter((l) => l.daysAgo === 0).length === 2, "hoy muestra los registros");

  // ── Deshacer ──
  await deleteWear(db, user.id, r2.wearLogId);
  await deleteWear(db, user.id, r1.wearLogId);
  const p2 = await db.garment.findUniqueOrThrow({ where: { id: ids.P2! } });
  check(
    p2.wearCount === 0 && p2.lastWornAt === null,
    "deshacer deja la prenda como estaba (sin usos)",
  );
  const c2c = await db.garment.findUniqueOrThrow({ where: { id: ids.C2! } });
  check(c2c.wearCount === 0, "deshacer recalcula usos con lo que queda registrado");
  // Ayer, por si se olvidó.
  const y = await checkIn(db, user.id, { garmentIds: [ids.P2], daysAgo: 1 });
  const p2b = await db.garment.findUniqueOrThrow({ where: { id: ids.P2! } });
  check(
    p2b.lastWornAt?.getTime() === colombiaToday().getTime() - DAY && y.outfitId === null,
    "registrar ayer una prenda suelta (sin pinta)",
  );

  // ── Acciones sobre alertas ──
  await refreshAlerts(db, user.id, now);
  const list = (await listAlerts(db, storage, user.id)).alerts;
  const c3Alert = list.find((a) => a.garment.code === "C3")!;
  await actOnAlert(db, user.id, c3Alert.id, { action: "snooze" });
  await refreshAlerts(db, user.id, now);
  check(
    !(await listAlerts(db, storage, user.id)).alerts.some((a) => a.garment.code === "C3"),
    "pausar 30 días la calla",
  );
  const c2Alert = (await db.alert.findFirst({
    where: { userId: user.id, garmentId: ids.C2, status: "OPEN" },
  }))!;
  check(!!c2Alert, "deshacer el uso vuelve a abrir la alerta");
  const sold = await actOnAlert(db, user.id, c2Alert.id, { action: "vender" });
  const c2d = await db.garment.findUniqueOrThrow({ where: { id: ids.C2! } });
  check(sold.status === "TO_SELL" && c2d.status === "TO_SELL", "«Vender» la pasa a para vender");

  // ── Estadísticas ──
  const stats = await closetStats(db, storage, user.id);
  console.log(
    `  más usadas: ${stats.mostUsed.map((g) => g.code).join(",")} · huérfanas: ${stats.orphans.map((g) => `${g.code}(${g.partners})`).join(",")} · costo por uso: ${stats.costPerUse.map((g) => `${g.code}=${g.costPerUse}`).join(",")}`,
  );
  check(!stats.mostUsed.some((g) => g.code === "C2"), "las que se van a vender no cuentan");
  check(stats.orphans.length > 0, "con tan pocas prendas hay huérfanas");
  check(stats.costPerUse.find((g) => g.code === "C3")?.costPerUse === 75000, "costo por uso");

  // ── Análisis con IA (camisa dibujada) ──
  const png = shirtPng([96, 110, 60], Date.now() % 200);
  const { signedUploadUrl } = await storage.createSignedUpload(shirtPath);
  const put = await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(png),
  });
  if (!put.ok) throw new Error(`subida: HTTP ${put.status}`);
  const t0 = Date.now();
  const a = await analyzeGarment({ db, storage, ai: aiDeps }, ids.C3!, { now });
  console.log(`  análisis en ${((Date.now() - t0) / 1000).toFixed(1)} s:`, JSON.stringify(a));
  check(!!a && a.causas.length >= 1 && a.causas.length <= 3, "da entre 1 y 3 causas");
  check(!!a?.siguiente_paso, "da un siguiente paso");
  check(
    a?.accion !== "probar" || a.outfit_para_probar.includes("C3"),
    "si dice probar, la pinta incluye la prenda",
  );
  const sell = await analyzeGarment({ db, storage, ai: aiDeps }, ids.C3!, { now, sell: true });
  const c3 = await db.garment.findUniqueOrThrow({ where: { id: ids.C3! } });
  console.log(`  anuncio:\n${c3.marketplaceText}`);
  check(
    sell?.accion === "vender" && !!c3.marketplaceText && c3.analysisStatus === "READY",
    "con «vender» escribe el anuncio para Marketplace",
  );
} finally {
  await storage.deleteObjects([shirtPath]).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: rotación");

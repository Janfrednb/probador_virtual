/**
 * Criterio de la 2.13 sin gastar IA: con 60 usos registrados hoy, la llamada 61 se bloquea antes
 * de llegar a Claude, crear un viaje da 429 con mensaje claro y el reporte muestra el costo del mes.
 *
 *   corepack pnpm --filter @pv/api smoke:quota
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { AI_DAILY_LIMIT } from "@pv/shared";
import { AiQuotaError, aiUsageReport, assertAiQuota } from "../src/modules/ai/usage.ts";
import { createTrip } from "../src/modules/trips/service.ts";

const db = new PrismaClient();
let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

const user = await db.user.create({ data: { authId: `smoke-quota-${randomUUID()}` } });
try {
  const row = {
    userId: user.id,
    model: "claude-opus-5-5",
    promptVersion: "smoke",
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 3000,
    latencyMs: 1,
    ok: true,
  };
  await db.aiCallLog.createMany({
    data: Array.from({ length: AI_DAILY_LIMIT - 1 }, (_, i) => ({
      ...row,
      task: i < 50 ? "tag_garment" : "plan_trip",
    })),
  });
  await assertAiQuota(db, user.id);
  check(true, `con ${AI_DAILY_LIMIT - 1} usos todavía deja llamar`);

  await db.aiCallLog.create({ data: { ...row, task: "tag_garment" } });
  const err = await assertAiQuota(db, user.id).catch((e: unknown) => e);
  check(
    err instanceof AiQuotaError && err.status === 429,
    `con ${AI_DAILY_LIMIT} usos se bloquea con 429: "${(err as Error).message}"`,
  );

  // Para que createTrip pase la revisión del clóset y llegue al tope
  for (const [category, code] of [
    ["TOP", "C1"],
    ["BOTTOM", "P1"],
  ] as const) {
    await db.garment.create({
      data: { userId: user.id, category, code, photoPath: `x/${randomUUID()}`, status: "ACTIVE" },
    });
  }
  const tripErr = await createTrip(db, user.id, {
    destination: "Cali",
    startDate: "2027-02-01",
    climate: "CALOR",
    days: ["OFICINA"],
  }).catch((e: unknown) => e);
  const trips = await db.trip.count({ where: { userId: user.id } });
  check(tripErr instanceof AiQuotaError && trips === 0, "crear un viaje da 429 y no crea nada");

  const report = await aiUsageReport(db, user.id);
  console.log(`  ${JSON.stringify(report)}`);
  check(
    report.today.calls === AI_DAILY_LIMIT &&
      report.month.calls === AI_DAILY_LIMIT &&
      report.month.byTask[0]?.task === "tag_garment" &&
      report.month.costUsd > 0,
    `reporte: hoy ${report.today.calls}/${report.today.limit}, mes ~US$${report.month.costUsd}`,
  );
} finally {
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: tope diario de IA y reporte de costo");

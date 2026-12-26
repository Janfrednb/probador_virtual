/**
 * Plan semanal (Fase 3) con la IA real y un clóset inventado (usuario temporal, se borra):
 * - una semana de 6 días con ocasión sale con 6 pintas del clóset, distintas, sin repetir
 *   la parte de arriba (ni vestido ni capa) en días seguidos; el domingo libre queda vacío;
 * - cambiar un día da otra pinta que respeta a sus vecinos.
 * Hace 2-3 llamadas a Claude (centavos).
 *
 *   corepack pnpm --filter @pv/api smoke:week
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { createJobHandlers } from "../src/modules/jobs/handlers.ts";
import { startWorker } from "../src/modules/jobs/queue.ts";
import { createWeek, getWeek, swapWeekDay } from "../src/modules/week/service.ts";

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

const closet: [GarmentCategory, string, string, string, number][] = [
  ["TOP", "C", "camisa oxford", "blanco", 3],
  ["TOP", "C", "camiseta básica", "negro", 2],
  ["TOP", "C", "polo de punto", "camel", 3],
  ["TOP", "C", "camisa de lino", "verde oliva", 3],
  ["TOP", "C", "suéter delgado", "gris medio", 3],
  ["TOP", "C", "camisa a rayas finas", "azul claro", 4],
  ["BOTTOM", "P", "jean recto", "azul oscuro", 2],
  ["BOTTOM", "P", "chino", "beige", 3],
  ["BOTTOM", "P", "pantalón sastre", "azul marino", 4],
  ["OUTERWEAR", "Ch", "blazer", "azul marino", 4],
  ["SHOES", "Z", "tenis blancos", "blanco", 2],
  ["SHOES", "Z", "mocasines", "café", 4],
];

const user = await db.user.create({ data: { authId: `smoke-week-${randomUUID()}` } });
const worker = startWorker(db, {
  handlers: createJobHandlers({ db, storage }),
  pollMs: 500,
  log: () => undefined,
});

// Próximo lunes (UTC)
const today = new Date();
const monday = new Date(
  Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate() + ((8 - today.getUTCDay()) % 7 || 7),
  ),
);
const weekStart = monday.toISOString().slice(0, 10);
type Week = NonNullable<Awaited<ReturnType<typeof getWeek>>["week"]>;

function checkWeek(w: Week, label: string) {
  const days = w.days.filter((d) => d.outfit);
  const top = (d: Week["days"][number]) =>
    new Set(
      d
        .outfit!.garments.filter(
          (g) => g.category === "TOP" || g.category === "DRESS" || g.category === "OUTERWEAR",
        )
        .map((g) => g.id),
    );
  let clash = false;
  for (let i = 1; i < w.days.length; i++) {
    const a = w.days[i - 1]!;
    const b = w.days[i]!;
    if (a.outfit && b.outfit && [...top(b)].some((id) => top(a).has(id))) clash = true;
  }
  const sigs = new Set(
    days.map((d) =>
      d
        .outfit!.garments.map((g) => g.code)
        .sort()
        .join("+"),
    ),
  );
  check(!clash, `${label}: nada visible repetido en días seguidos`);
  check(sigs.size === days.length, `${label}: pintas distintas`);
}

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
        pattern: subcategory.includes("rayas") ? "rayas" : "liso",
        seasons: ["templado"],
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
  }
  const t0 = Date.now();
  const created = await createWeek(db, user.id, {
    weekStart,
    days: ["ESTUDIO", "CLIENTES", "ESTUDIO", "CLIENTES", "SALIDA", "CASUAL", null],
  });
  let week = created as Week;
  for (let i = 0; i < 240 && week.planStatus !== "READY" && week.planStatus !== "ERROR"; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    week = (await getWeek(db, storage, user.id, weekStart)).week!;
  }
  console.log(
    `  semana en ${((Date.now() - t0) / 1000).toFixed(1)} s · ${week.planNote ?? "(sin nota)"}`,
  );
  for (const d of week.days)
    console.log(
      `  ${d.dayIndex} ${d.occasion ?? "libre"}: ${d.outfit?.garments.map((g) => g.code).join("+") ?? "—"} ${d.why ?? ""}`,
    );
  check(week.planStatus === "READY", "la semana queda lista");
  check(week.days.filter((d) => d.outfit).length === 6, "6 días con pinta");
  check(!week.days[6]!.outfit, "el domingo libre queda sin pinta");
  check(!!week.planNote, "la IA explica la semana");
  checkWeek(week, "semana");

  const before = week.days[2]!.outfit!.garments.map((g) => g.code)
    .sort()
    .join("+");
  await swapWeekDay(db, user.id, week.id, "3");
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    week = (await getWeek(db, storage, user.id, weekStart)).week!;
    if (!week.days[2]!.swapping) break;
  }
  const after = week.days[2]!.outfit?.garments.map((g) => g.code)
    .sort()
    .join("+");
  console.log(`  miércoles: ${before} → ${after}`);
  check(!!after && after !== before, "cambiar un día da otra pinta");
  checkWeek(week, "después del cambio");
} finally {
  await worker.stop();
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: plan semanal");

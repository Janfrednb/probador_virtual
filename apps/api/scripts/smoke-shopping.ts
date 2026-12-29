/**
 * Fase 5 (compras) contra la base real y la IA real, con un clóset inventado (usuario temporal,
 * se borra):
 * - la IA propone la lista; el código la reparte por mes sin pasarse del presupuesto;
 * - comprar descuenta del mes; vender una prenda recalcula la lista sola;
 * - "¿Lo compro?" con una camiseta DIBUJADA y precio: decisión, combina con, costo por uso.
 * Hace 2 llamadas a Claude (centavos).
 *
 *   corepack pnpm --filter @pv/api smoke:shopping
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import {
  addCheckToList,
  checkPurchase,
  listShopping,
  refreshIdeas,
  updateItem,
} from "../src/modules/shopping/shopping.ts";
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
const deps = { db, storage, ai: aiDeps };
const cop = (n: number) => n.toLocaleString("es-CO");

// Clóset con huecos claros: muchas partes de arriba, un solo pantalón, sin chaqueta.
const closet: [GarmentCategory, string, string, string, number][] = [
  ["TOP", "C1", "camisa oxford", "blanco", 3],
  ["TOP", "C2", "camiseta básica", "negro", 2],
  ["TOP", "C3", "polo de punto", "camel", 3],
  ["TOP", "C4", "camiseta básica", "gris", 2],
  ["TOP", "C5", "camisa de lino", "azul claro", 3],
  ["BOTTOM", "P1", "jean recto", "azul oscuro", 2],
  ["SHOES", "Z1", "tenis", "blanco", 2],
];

const user = await db.user.create({
  data: {
    authId: `smoke-shop-${randomUUID()}`,
    onboardedAt: new Date(),
    monthlyBudgetCop: 150_000,
    preferredStores: ["Koaj", "Arturo Calle"],
  },
});
const paths: string[] = [];

const assertWithinBudget = (l: Awaited<ReturnType<typeof listShopping>>, when: string) => {
  const ok = l.months.every((m) => m.totalCop <= m.availableCop && m.availableCop <= l.budgetCop);
  check(ok, `${when}: ningún mes pasa del presupuesto`);
};

try {
  const ids: Record<string, string> = {};
  for (const [category, code, subcategory, primaryColor, formality] of closet) {
    const g = await db.garment.create({
      data: {
        userId: user.id,
        code,
        category,
        subcategory,
        primaryColor,
        formality,
        pattern: "liso",
        seasons: ["templado"],
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
    ids[code] = g.id;
  }

  // ── Lista con la IA ──
  const t0 = Date.now();
  const l1 = await refreshIdeas(deps, user.id);
  console.log(`  ideas en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const [i, m] of l1.months.entries())
    for (const it of m.items)
      console.log(
        `  mes ${i + 1}: ${it.description} · ${cop(it.priceMinCop ?? 0)}-${cop(it.priceMaxCop ?? 0)} · abre ${it.impact?.newOutfits} / complementa ${it.impact?.improves} · ${it.stores.join(", ")}`,
      );
  for (const it of l1.apart) console.log(`  aparte (${it.reason}): ${it.description}`);
  const all = [...l1.months.flatMap((m) => m.items), ...l1.apart];
  check(all.length >= 4, `la IA propone ideas (${all.length})`);
  check(
    all.some((i) => i.category === "BOTTOM"),
    "con 5 partes de arriba y 1 pantalón, propone algo de abajo",
  );
  assertWithinBudget(l1, "al proponer");
  const first = l1.months[0]!.items[0] ?? l1.months.find((m) => m.items.length)?.items[0];
  check(!!first && first.impact!.newOutfits + first.impact!.improves > 0, "lo primero abre pintas");
  const bottomFirst = all.find((i) => i.category === "BOTTOM");
  check(
    !!bottomFirst && (bottomFirst.impact?.newOutfits ?? 0) >= 3,
    `un pantalón nuevo abre varias pintas (${bottomFirst?.impact?.newOutfits})`,
  );

  // ── Comprar descuenta del mes ──
  if (first) {
    const l2 = await updateItem(db, user.id, first.id, { status: "BOUGHT", pricePaidCop: 90_000 });
    check(l2.spentThisMonthCop === 90_000, "comprar descuenta del mes");
    check(l2.months[0]!.availableCop === 60_000, "este mes quedan 60.000");
    assertWithinBudget(l2, "después de comprar");
  }

  // ── Vender una prenda recalcula ──
  const before = await listShopping(db, user.id);
  const imp = (l: typeof before) =>
    new Map(
      [...l.months.flatMap((m) => m.items), ...l.apart].map((i) => [
        i.id,
        i.impact?.newOutfits ?? 0,
      ]),
    );
  await db.garment.update({ where: { id: ids.C5! }, data: { status: "SOLD" } });
  await db.garment.update({ where: { id: ids.C4! }, data: { status: "GIVEN" } });
  const after = await listShopping(db, user.id);
  const a = imp(before);
  const b = imp(after);
  check(
    [...a].some(([id, n]) => (b.get(id) ?? n) < n),
    "al vender/regalar prendas, las pintas que abre cada idea se recalculan",
  );
  assertWithinBudget(after, "después de vender");

  // ── ¿Lo compro? (camiseta beige dibujada, 79.900) ──
  const path = `evaluations/${user.id}/${randomUUID()}.png`;
  paths.push(path);
  const { signedUploadUrl } = await storage.createSignedUpload(path);
  await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(shirtPng([214, 196, 160], 7)),
  });
  const t1 = Date.now();
  const res = await checkPurchase(deps, user.id, {
    photoPaths: [path],
    priceCop: 79_900,
    store: "Koaj",
  });
  const c = res.check!;
  console.log(
    `  ¿lo compro? en ${((Date.now() - t1) / 1000).toFixed(1)} s: ${c.decision} · ${c.item.description} · combina con ${c.impact.combinesCount} · pintas nuevas ${c.impact.newOutfits} · costo por uso ${cop(c.costPerUseCop ?? 0)} (${c.usesPerYear} usos)`,
  );
  console.log(`  razón: ${c.ai.razon}${c.adjustment ? ` | ajuste: ${c.adjustment}` : ""}`);
  check(c.item.category === "TOP", "reconoce que es una parte de arriba");
  check(c.item.priceCop === 79_900, "usa el precio que dio la persona");
  check(c.costPerUseCop === Math.round(79_900 / c.usesPerYear), "costo por uso = precio / usos");
  check(
    c.decision !== "comprar" || c.impact.combinesCount >= 3,
    "nunca dice «comprar» si combina con menos de 3",
  );
  check(c.remainingThisMonthCop === 60_000, "conoce lo que queda del mes");
  const added = await addCheckToList(db, storage, user.id, res.id, { bought: true });
  check(added.inList?.status === "BOUGHT", "«La compré» queda anotada");
  const l3 = await listShopping(db, user.id);
  check(l3.spentThisMonthCop === 90_000 + 79_900, "y descuenta del mes");
  assertWithinBudget(l3, "al final");
} finally {
  if (paths.length) await storage.deleteObjects(paths).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: compras");

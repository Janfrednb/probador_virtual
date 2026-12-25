/**
 * Criterio de la 2.14 con la IA real y dos fotos dibujadas (maniquí con camiseta blanca y jean;
 * no son personas):
 * - el análisis enlaza solo códigos del clóset (nunca inventa uno);
 * - una pinta propia con ≥ 2 prendas reconocidas queda guardada como favorita;
 * - el resumen de gustos se guarda en StyleProfile.learnedTastes y, si la persona lo edita,
 *   un nuevo resumen conserva su texto.
 * Hace 4 llamadas a Claude (unos centavos). Usuario temporal, se borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:favorites
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import {
  analyzeLook,
  editTastes,
  listFavorites,
  summarizeTastes,
  type LearnedTastes,
} from "../src/modules/favorites/favorites.ts";
import { figurePng } from "./lib/shirtPng.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
const deps = { db, storage, ai: aiDeps };
let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

const user = await db.user.create({ data: { authId: `smoke-favorites-${randomUUID()}` } });
const paths = [1, 2].map(() => `evaluations/${user.id}/${randomUUID()}.png`);

try {
  const closet: [GarmentCategory, string, string, string][] = [
    ["TOP", "C1", "camiseta cuello redondo manga larga", "blanco"],
    ["TOP", "C2", "camisa oxford", "azul cielo"],
    ["BOTTOM", "P1", "jean recto", "azul oscuro"],
    ["BOTTOM", "P2", "chino", "beige"],
    ["SHOES", "Z1", "tenis bajos", "negro"],
    ["OUTERWEAR", "Ch1", "sobrecamisa", "camel"],
  ];
  for (const [category, code, subcategory, primaryColor] of closet)
    await db.garment.create({
      data: {
        userId: user.id,
        category,
        code,
        subcategory,
        primaryColor,
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
  for (const p of paths) {
    const { signedUploadUrl } = await storage.createSignedUpload(p);
    const put = await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(figurePng("body")),
    });
    if (!put.ok) throw new Error(`subida: HTTP ${put.status}`);
  }
  const looks = await db.$transaction(
    paths.map((photoPath) => db.favoriteLook.create({ data: { userId: user.id, photoPath } })),
  );

  const t0 = Date.now();
  for (const l of looks) await analyzeLook(deps, l.id);
  console.log(`  análisis de 2 fotos: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // El último análisis encoló el resumen; aquí se corre a mano (sin depender de ningún worker).
  const queued = await db.job.deleteMany({
    where: { userId: user.id, type: "favorite.summarize" },
  });
  check(queued.count === 1, "al terminar el lote se encola el resumen de gustos");

  const view = await listFavorites(db, storage, user.id);
  const valid = new Set(closet.map((c) => c[1]));
  const items = view.looks.flatMap((l) => l.result?.prendas ?? []);
  console.log(
    `  prendas: ${items.map((p) => `${p.descripcion}→${p.codigo ?? "no está"}`).join(" | ")}`,
  );
  check(
    view.looks.every((l) => l.status === "READY") && items.length > 0,
    "las 2 fotos quedan analizadas",
  );
  check(
    items.every((p) => p.codigo === null || valid.has(p.codigo)),
    "solo códigos del clóset (o 'no está en tu clóset')",
  );
  const linked = items.filter((p) => p.codigo).length;
  console.log(
    `  enlazadas ${linked}/${items.length} (referencia; el criterio del 80 % se mide con fotos reales)`,
  );
  const saved = view.looks.filter((l) => l.outfitId);
  if (saved.length > 0) {
    const o = await db.outfit.findUniqueOrThrow({ where: { id: saved[0]!.outfitId! } });
    check(o.isFavorite, `pinta propia guardada como favorita (${o.signature})`);
  } else console.log("  (la IA no la tomó como pinta propia con ≥ 2 prendas: no se guardó pinta)");

  await summarizeTastes(deps, user.id);
  const p1 = await db.styleProfile.findUniqueOrThrow({ where: { userId: user.id } });
  const t1 = p1.learnedTastes as unknown as LearnedTastes;
  console.log(`  gustos: ${t1.resumen}`);
  console.log(
    `  ideas: ${t1.ideas.map((i) => `${i.titulo} (${i.prendas.join("+")})`).join(" | ")}`,
  );
  check(
    t1.fuente === "favoritas" && t1.pintas === 2 && t1.resumen.length > 0,
    "gustos guardados en learnedTastes",
  );
  check(
    t1.ideas.every((i) => i.prendas.length >= 2 && i.prendas.every((c) => valid.has(c))),
    "las ideas usan solo prendas del clóset",
  );

  await editTastes(db, user.id, { resumen: "Me gusta lo sencillo y con un toque camel." });
  await summarizeTastes(deps, user.id);
  const t2 = (await db.styleProfile.findUniqueOrThrow({ where: { userId: user.id } }))
    .learnedTastes as unknown as LearnedTastes;
  check(
    t2.resumen === "Me gusta lo sencillo y con un toque camel." && t2.editadoPorUsuario,
    "el resumen editado se conserva al volver a resumir",
  );
} finally {
  await storage.deleteObjects(paths).catch(() => undefined);
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: pintas favoritas, gustos aprendidos y resumen editable");

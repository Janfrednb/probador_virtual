/**
 * Criterio de la 2.10/2.11 con la IA real y una foto dibujada (maniquí con camiseta blanca,
 * jean y zapatos negros; no es una persona):
 * - la evaluación responde en < 25 s y solo cita códigos del clóset;
 * - "Guardar como pinta" crea un Outfit EVALUATION y la segunda vez lo reutiliza;
 * - "Me lo puse hoy" suma 1 uso a cada prenda y repetirlo el mismo día no vuelve a sumar.
 * Hace 1 llamada a Claude (unos centavos). Usuario temporal, se borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:evaluate
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { evaluateOutfit, saveAsOutfit, woreToday } from "../src/modules/evaluations/service.ts";
import { figurePng } from "./lib/shirtPng.ts";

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

const user = await db.user.create({ data: { authId: `smoke-evaluate-${randomUUID()}` } });
const photoPath = `evaluations/${user.id}/${randomUUID()}.png`;

try {
  const closet: [GarmentCategory, string, string, string][] = [
    ["TOP", "C1", "camiseta cuello redondo", "blanco"],
    ["TOP", "C2", "camisa oxford", "azul cielo"],
    ["BOTTOM", "P1", "jean recto", "azul oscuro"],
    ["BOTTOM", "P2", "chino", "beige"],
    ["SHOES", "Z1", "tenis bajos", "negro"],
    ["OUTERWEAR", "Ch1", "sobrecamisa", "camel"],
  ];
  for (const [category, code, subcategory, primaryColor] of closet) {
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
  }
  const { signedUploadUrl } = await storage.createSignedUpload(photoPath);
  const put = await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(figurePng("body")),
  });
  if (!put.ok) throw new Error(`subida: HTTP ${put.status}`);

  const t0 = Date.now();
  const ev = await evaluateOutfit({ db, storage, ai: aiDeps }, user.id, {
    photoPath,
    occasion: "CASUAL",
    codes: ["c1", "P1", "z1"],
  });
  const secs = (Date.now() - t0) / 1000;
  const r = ev.result!;
  console.log(`  ${r.veredicto}: ${r.titular}`);
  console.log(
    `  usadas ${r.prendas_usadas.join(", ")} · ajustes: ${r.ajustes.map((a) => a.accion).join(" | ")}`,
  );
  check(secs < 25, `respuesta en ${secs.toFixed(1)} s (< 25 s)`);
  const valid = new Set(closet.map((c) => c[1]));
  const cited = [
    ...r.prendas_usadas,
    ...r.ajustes.flatMap((a) => [a.prenda, a.reemplazo].filter((c): c is string => !!c)),
  ];
  check(
    cited.every((c) => valid.has(c)),
    `todos los códigos citados existen (${cited.join(", ")})`,
  );
  check(!!ev.photoUrl && ev.garments.length > 0, "detalle con foto firmada y prendas citadas");

  const s1 = await saveAsOutfit(db, user.id, ev.id);
  const s2 = await saveAsOutfit(db, user.id, ev.id);
  const outfit = await db.outfit.findUniqueOrThrow({ where: { id: s1.outfitId } });
  check(
    s1.created && !s2.created && s2.outfitId === s1.outfitId && outfit.origin === "EVALUATION",
    `guardar como pinta: ${s1.signature} (EVALUATION), la segunda vez la reutiliza`,
  );

  const w1 = await woreToday(db, user.id, ev.id);
  const w2 = await woreToday(db, user.id, ev.id);
  const worn = await db.garment.findMany({
    where: { userId: user.id, id: { in: s1.garments.map((g) => g.id) } },
    select: { wearCount: true, lastWornAt: true },
  });
  check(
    w1.counted && !w2.counted && worn.every((g) => g.wearCount === 1 && !!g.lastWornAt),
    "me lo puse hoy: +1 uso por prenda; repetirlo hoy no suma",
  );
} finally {
  await storage.deleteObjects([photoPath]).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: evaluación con foto, guardar pinta y registrar uso");

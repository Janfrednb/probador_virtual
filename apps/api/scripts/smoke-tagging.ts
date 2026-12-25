/**
 * Criterio de la 2.4 contra Supabase y Claude reales:
 * - una prenda nueva se etiqueta sola por la cola (worker real);
 * - la misma foto en otra prenda → 0 llamadas nuevas a la IA (TagCache);
 * - lo que el usuario corrigió a mano no se sobreescribe al re-etiquetar;
 * - 2.5: si la IA coincide con la categoría, la prenda se activa sola con su código; si no,
 *   queda por confirmar con la sugerencia de la IA y recibe el código al confirmar.
 * Usa un usuario temporal y una camiseta dibujada (sin fotos reales); borra todo al final.
 * Hace 1 llamada a Claude (~1 centavo de dólar).
 *
 *   corepack pnpm --filter @pv/api smoke:tagging
 */
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import type { AiCallLogRow } from "../src/modules/ai/service.ts";
import {
  confirmGarments,
  enqueueTag,
  listToReview,
  updateGarment,
} from "../src/modules/garments/service.ts";
import { tagGarment, tagHashOf } from "../src/modules/garments/tagging.ts";
import { createJobHandlers } from "../src/modules/jobs/handlers.ts";
import { startWorker } from "../src/modules/jobs/queue.ts";
import { shirtPng } from "./lib/shirtPng.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
};

// Camiseta azul marino; el ruido hace que cada corrida sea una foto "nueva" para la caché.
const png = shirtPng([31, 42, 68], Date.now() % 200);
const tagHash = tagHashOf(png);
const user = await db.user.create({ data: { authId: `smoke-tagging-${randomUUID()}` } });
const paths = [1, 2].map(() => `garments/${user.id}/${randomUUID()}.png`);

try {
  for (const path of paths) {
    const { signedUploadUrl } = await storage.createSignedUpload(path);
    const put = await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(png),
    });
    if (!put.ok) throw new Error(`subida: HTTP ${put.status}`);
  }
  const [g1, g2] = await Promise.all(
    paths.map((photoPath, i) =>
      // Como las crea la app: DRAFT y sin código. La 2 se guarda a propósito como pantalón.
      db.garment.create({
        data: { userId: user.id, category: i === 0 ? "TOP" : "BOTTOM", photoPath, status: "DRAFT" },
      }),
    ),
  );

  // 1. Prenda 1 por la cola, con el worker y los handlers reales.
  await enqueueTag(db, user.id, g1!.id);
  const worker = startWorker(db, {
    handlers: createJobHandlers({ db, storage }),
    pollMs: 300,
    log: (m) => console.log(`  [jobs] ${m}`),
  });
  for (let i = 0; i < 120; i++) {
    const g = await db.garment.findUniqueOrThrow({ where: { id: g1!.id } });
    if (g.tagStatus === "READY" || g.tagStatus === "ERROR") break;
    await sleep(500);
  }
  await worker.stop();
  const t1 = await db.garment.findUniqueOrThrow({ where: { id: g1!.id } });
  check(t1.tagStatus === "READY", `prenda 1 etiquetada por la cola (${t1.tagStatus})`);
  console.log(
    `  → ${t1.subcategory} | ${t1.primaryColor} ${t1.colorHex} | ${t1.pattern} | ${t1.fit} | formalidad ${t1.formality} | ${t1.seasons.join(", ")}`,
  );
  console.log(`  → notas: ${t1.usageNotes}`);
  check(t1.tagHash === tagHash, "tagHash = sha256 de la foto + versión del prompt");
  check(
    t1.status === "ACTIVE" && t1.code === "C1",
    `2.5: la IA coincide (camiseta en Camisetas) → activa sola como ${t1.code}`,
  );

  // 2. Prenda 2, misma foto: sale de la caché, sin llamar a la IA.
  const logs: AiCallLogRow[] = [];
  const countingAi = () => ({
    client: new Anthropic(),
    log: async (row: AiCallLogRow) => logs.push(row),
  });
  const source2 = await tagGarment({ db, storage, ai: countingAi }, g2!.id);
  check(source2 === "cache" && logs.length === 0, `misma foto → caché, 0 llamadas (${source2})`);
  const aiCalls = await db.aiCallLog.count({ where: { userId: user.id, task: "tag_garment" } });
  check(aiCalls === 1, `1 sola llamada a la IA para las 2 prendas (AiCallLog: ${aiCalls})`);

  // 2.5: la prenda 2 se guardó como pantalón pero es una camiseta → queda por confirmar.
  const draft = await db.garment.findUniqueOrThrow({ where: { id: g2!.id } });
  check(draft.status === "DRAFT" && draft.code === null, "la IA difiere → sigue sin código");
  const review = await listToReview(db, storage, user.id);
  check(
    review.length === 1 &&
      review[0]!.suggestedCategory === "TOP" &&
      review[0]!.category === "BOTTOM",
    `aparece por confirmar: eligió ${review[0]?.category}, la IA sugiere ${review[0]?.suggestedCategory}`,
  );
  const [confirmed] = await confirmGarments(db, user.id, {
    items: [{ id: g2!.id, category: "TOP" }],
  });
  check(confirmed?.code === "C2", `al confirmar Camisetas recibe ${confirmed?.code} (sin huecos)`);

  // 3. El usuario corrige el color de la prenda 2; re-etiquetar no lo pisa.
  await updateGarment(db, storage, user.id, g2!.id, { primaryColor: "Vino" });
  await db.garment.update({ where: { id: g2!.id }, data: { tagStatus: "PENDING" } });
  await tagGarment({ db, storage, ai: countingAi }, g2!.id);
  const t2 = await db.garment.findUniqueOrThrow({ where: { id: g2!.id } });
  check(
    t2.primaryColor === "vino" && t2.tagsSource === "MANUAL",
    `corrección manual respetada (color=${t2.primaryColor}, origen=${t2.tagsSource})`,
  );
  check(t2.pattern === t1.pattern && t2.formality === t1.formality, "el resto sí quedó etiquetado");
} finally {
  await storage.deleteObjects(paths).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.tagCache.deleteMany({ where: { tagHash } });
  await db.user.delete({ where: { id: user.id } }); // borra prendas y trabajos en cascada
  await db.$disconnect();
}

if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: etiquetado por la cola, caché por foto y correcciones respetadas");

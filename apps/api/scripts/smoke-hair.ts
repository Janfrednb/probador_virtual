/**
 * Fase 7 (pelo y barba) con la IA real, la base y Storage. Usa caras DIBUJADAS (no personas)
 * y un usuario temporal que se borra al final.
 * - el análisis trae 1-2 cortes con instrucciones para el barbero y peinado;
 * - el segundo análisis compara con el primero (antes/después) y lo enlaza;
 * - historial y borrado (con sus fotos).
 *
 *   corepack pnpm --filter @pv/api smoke:hair
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { analyzeHair, deleteHair, getHair, listHair } from "../src/modules/hair/hair.ts";
import { figurePng } from "./lib/shirtPng.ts";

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
const user = await db.user.create({
  data: { authId: `smoke-hair-${randomUUID()}`, onboardedAt: new Date() },
});

async function upload(png: Buffer) {
  const path = `evaluations/${user.id}/${randomUUID()}.png`;
  const { signedUploadUrl } = await storage.createSignedUpload(path);
  const r = await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(png),
  });
  if (!r.ok) throw new Error(`upload ${r.status}`);
  return path;
}

try {
  const bad = await analyzeHair(deps, user.id, { frontPath: "evaluations/otro/x.png" }).catch(
    (e: Error) => e.message,
  );
  check(typeof bad === "string", "no acepta fotos de otra cuenta");

  const t0 = Date.now();
  const a = await analyzeHair(deps, user.id, {
    frontPath: await upload(figurePng("face")),
    profilePath: await upload(figurePng("face", 240, 300)),
    goal: "algo fácil de peinar para ir a reuniones con clientes",
  });
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  const r = a.result!;
  check(a.status === "READY" && !!r, "análisis listo");
  check(r.cortes.length >= 1 && r.cortes.length <= 2, `1-2 cortes (${r.cortes.length})`);
  check(
    r.cortes.every((c) => c.instrucciones_barbero.length > 0 && c.frase_para_pedirlo.length > 0),
    "cada corte trae instrucciones y frase para pedirlo",
  );
  console.log(`  → ${r.cortes.map((c) => c.nombre).join(" | ")}`);
  console.log(`  → ${r.cortes[0]!.instrucciones_barbero.join(" / ")}`);
  check(r.peinado.pasos.length > 0, `peinado: ${r.peinado.producto}, ${r.peinado.minutos} min`);
  check(r.comparacion_antes_despues === null && a.before === null, "el primero no compara");
  check(!!a.frontUrl && (await fetch(a.frontUrl)).ok, "la foto firmada abre");
  check(
    !JSON.stringify(r).match(/minoxidil|finasteride|trasplante|bótox|botox/i),
    "sin medicamentos ni procedimientos",
  );

  const b = await analyzeHair(deps, user.id, { frontPath: await upload(figurePng("face")) });
  check(b.before?.id === a.id && !!b.before.frontUrl, "el segundo enlaza la foto de antes");
  check(!!b.result?.comparacion_antes_despues, "el segundo compara antes/después");
  console.log(`  → ${b.result?.comparacion_antes_despues}`);

  const list = await listHair(db, storage, user.id);
  check(list.length === 2 && list[0]!.id === b.id, "historial del más nuevo al más viejo");

  const paths = (await db.evaluation.findUniqueOrThrow({ where: { id: a.id } })).photoPaths;
  await deleteHair(db, storage, user.id, a.id);
  check(!(await storage.objectExists(paths[0]!)), "borrar un análisis borra sus fotos");
  check((await getHair(db, storage, user.id, b.id)).before === null, "sin 'antes' si se borró");
} finally {
  const paths = await storage.listUserObjects("evaluations", user.id).catch(() => []);
  if (paths.length) await storage.deleteObjects(paths).catch(() => undefined);
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: pelo y barba");

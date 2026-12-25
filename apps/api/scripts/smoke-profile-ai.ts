/**
 * Criterio de la 2.8/2.9 con la IA real y fotos dibujadas (un maniquí, no una persona):
 * - genera el perfil por la cola en < 60 s y, sin perfil previo, lo aplica completo;
 * - nada habla del cuerpo (peso, defectos…), solo proporciones y cortes;
 * - si la persona ya editó, la nueva propuesta NO pisa nada hasta aceptar un bloque.
 * Hace 2 llamadas a Claude (unos centavos). Usuario temporal, se borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:profile-ai
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { createJobHandlers } from "../src/modules/jobs/handlers.ts";
import { startWorker } from "../src/modules/jobs/queue.ts";
import {
  acceptBlocks,
  bodyTalk,
  getDraft,
  requestGeneration,
} from "../src/modules/profile/generate.ts";
import { getProfile, saveProfile } from "../src/modules/profile/service.ts";
import { figurePng } from "./lib/shirtPng.ts";
import { StyleProfileSchema } from "@pv/shared/ai";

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

const user = await db.user.create({
  data: {
    authId: `smoke-profile-${randomUUID()}`,
    heightCm: 168,
    city: "Medellín",
    stylesLiked: ["minimalista", "ejecutiva relajada"],
    stylesDisliked: ["estampados grandes"],
    declaredRules: ["nada de jean con jean"],
    weeklyOccasions: { CLIENTES: 4, SALIDA: 1 },
  },
});
const paths: string[] = [];
const worker = startWorker(db, {
  handlers: createJobHandlers({ db, storage }),
  pollMs: 500,
  log: () => undefined,
});

async function waitDraft() {
  for (let i = 0; i < 180; i++) {
    const d = await getDraft(db, user.id);
    if (d && (d.status === "READY" || d.status === "ERROR")) return d;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("la generación no terminó en 3 minutos");
}

try {
  for (const [type, kind] of [
    ["BODY_FRONT", "body"],
    ["BODY_SIDE", "body"],
    ["FACE_FRONT", "face"],
    ["FACE_PROFILE", "face"],
  ] as const) {
    const path = `body-photos/${user.id}/${randomUUID()}.png`;
    const { signedUploadUrl } = await storage.createSignedUpload(path);
    const put = await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(figurePng(kind)),
    });
    if (!put.ok) throw new Error(`subida: HTTP ${put.status}`);
    paths.push(path);
    await db.bodyPhoto.create({ data: { userId: user.id, type, storagePath: path } });
  }

  // ── Primera generación: sin perfil previo se aplica completa ──
  const t0 = Date.now();
  await requestGeneration(db, user.id);
  const d1 = await waitDraft();
  const secs = Math.round((Date.now() - t0) / 1000);
  check(d1.status === "READY", `propuesta lista (${d1.status} ${d1.error ?? ""})`);
  check(secs < 60, `en ${secs} s (< 60 s)`);
  const p = d1.proposal!;
  console.log(`  estilo: ${p.targetStyle}`);
  console.log(`  prioridades: ${p.priorities!.join(" | ")}`);
  console.log(`  paleta: ${p.palette!.map((c) => `${c.nombre} ${c.hex}`).join(", ")}`);
  console.log(`  subtono ${p.subtone}, contraste ${p.contrast}, cara ${p.faceShape}`);
  console.log(`  reglas: ${p.rules!.map((r) => r.texto).join(" | ")}`);
  console.log(
    `  fotos: ${p.photoQuality.map((q) => `${q.tipo}:${q.ok ? "ok" : q.problema}`).join(", ")}`,
  );
  const raw = await db.profileGeneration.findUniqueOrThrow({ where: { userId: user.id } });
  check(
    bodyTalk(StyleProfileSchema.parse(raw.result)).length === 0,
    "sin lenguaje sobre el cuerpo",
  );
  check(
    p.priorities!.length === 3 && p.palette!.length >= 6 && p.rules!.length >= 3,
    `3 prioridades, ${p.palette!.length} colores, ${p.rules!.length} reglas`,
  );
  const prof1 = await getProfile(db, user.id);
  check(
    !!prof1 && prof1.targetStyle === p.targetStyle && prof1.editedByUser === false,
    "sin perfil previo → aplicado completo y marcado como de la IA",
  );

  // ── La persona edita; regenerar no pisa nada hasta aceptar ──
  await saveProfile(db, user.id, { targetStyle: "Mi estilo escrito a mano" }, "patch");
  await requestGeneration(db, user.id);
  const d2 = await waitDraft();
  const prof2 = await getProfile(db, user.id);
  check(
    d2.status === "READY" &&
      prof2!.targetStyle === "Mi estilo escrito a mano" &&
      prof2!.editedByUser,
    "con ediciones, la nueva propuesta queda aparte y no pisa el perfil",
  );
  await acceptBlocks(db, user.id, { blocks: ["colores"] });
  const prof3 = await getProfile(db, user.id);
  check(
    prof3!.targetStyle === "Mi estilo escrito a mano" &&
      prof3!.palette.map((c) => c.hex).join() === d2.proposal!.palette!.map((c) => c.hex).join(),
    "aceptar solo 'colores' cambia la paleta y deja el estilo escrito a mano",
  );
} finally {
  await worker.stop();
  await storage.deleteObjects(paths).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: perfil con IA, sin lenguaje sobre el cuerpo, y aceptar por bloques");

/**
 * Varias fotos por prenda (pedido del 2026-12-26). Con la IA real y dibujos (no son personas):
 * un vestido de frente y el mismo de espalda con escote; la IA debe anotar el detalle de la
 * espalda en designDetails, que luego entra al INVENTARIO. Además: tope de 4 fotos, quitar,
 * cambiar la principal y borrar la prenda con todas sus fotos.
 * Hace 1-2 llamadas a Claude (centavos). Usuario temporal, se borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:garment-photos
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { thumbPathFor } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { buildContext } from "../src/modules/ai/context.ts";
import { deleteGarments } from "../src/modules/garments/delete.ts";
import { addPhoto, removePhoto, setMainPhoto } from "../src/modules/garments/photos.ts";
import { createGarments, getGarment } from "../src/modules/garments/service.ts";
import { tagGarment } from "../src/modules/garments/tagging.ts";
import { paintPng } from "./lib/shirtPng.ts";

process.env.TAG_ON_CREATE = "off"; // el etiquetado se corre aquí, no en el worker de Render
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

// Vestido vino tinto colgado en un gancho, sobre pared clara. `back`: espalda con escote en V
// profundo (se ve la pared a través) y un lazo.
const W = 480;
const H = 720;
function dressPng(back: boolean, tint = 0): Buffer {
  return paintPng(W, H, (x, y) => {
    const u = x / W;
    const v = y / H;
    const wall: [number, number, number] = [236 - tint, 232 - tint, 226 - tint];
    // gancho
    if (Math.abs(u - 0.5) < 0.006 && v > 0.03 && v < 0.1) return [90, 90, 90];
    if (v > 0.1 && v < 0.115 && Math.abs(u - 0.5) < 0.2 - (v - 0.1) * 2) return [90, 90, 90];
    const half = v < 0.4 ? 0.11 + (v - 0.12) * 0.1 : 0.14 + (v - 0.4) * 0.45;
    const inDress = v > 0.12 && v < 0.92 && Math.abs(u - 0.5) < half;
    const straps = v > 0.1 && v < 0.14 && Math.abs(Math.abs(u - 0.5) - 0.09) < 0.015;
    if (!inDress && !straps) return wall;
    if (back) {
      // escote en V hasta la cintura
      const depth = 0.12 + (0.11 - Math.abs(u - 0.5)) * 2.6;
      if (v < depth && Math.abs(u - 0.5) < 0.1) return wall;
      // lazo en la cintura
      if (Math.abs(v - 0.42) < 0.018 && Math.abs(u - 0.5) < 0.07) return [60, 10, 25];
    } else if (v < 0.17 && Math.abs(u - 0.5) < 0.05) return wall; // escote redondo pequeño adelante
    const shade = 1 - 0.15 * Math.abs(u - 0.5) * 4;
    return [Math.round(128 * shade), Math.round(22 * shade), Math.round(45 * shade)];
  });
}

async function upload(path: string, png: Buffer) {
  for (const p of [path, thumbPathFor(path)]) {
    const { signedUploadUrl } = await storage.createSignedUpload(p);
    const r = await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": p.endsWith("_t.webp") ? "image/webp" : "image/png" },
      body: new Uint8Array(png),
    });
    if (!r.ok) throw new Error(`subida: HTTP ${r.status}`);
  }
}

const user = await db.user.create({ data: { authId: `smoke-gphotos-${randomUUID()}` } });
try {
  const front = `garments/${user.id}/${randomUUID()}.png`;
  const backP = `garments/${user.id}/${randomUUID()}.png`;
  await upload(front, dressPng(false));
  await upload(backP, dressPng(true));

  const [r] = await createGarments(db, storage, user.id, {
    items: [{ photoPath: front, category: "DRESS", code: "V1", extraPhotoPaths: [backP] }],
  });
  check(!!r?.ok, "crear un vestido con foto de frente + espalda");
  const id = r!.ok ? r!.garment.id : "";

  const t0 = Date.now();
  await tagGarment({ db, storage, ai: aiDeps }, id);
  const g = await db.garment.findUniqueOrThrow({ where: { id } });
  console.log(`  etiquetado con 2 fotos en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`  tipo: ${g.subcategory} · detalles: ${g.designDetails ?? "(vacío)"}`);
  check(
    /espalda|escot|abiert|descubiert/i.test(g.designDetails ?? ""),
    "la IA anota el detalle de la espalda (designDetails)",
  );
  const ctx = await buildContext(db, user.id);
  check(
    ctx.blocks.some((b) => b.text.includes(g.designDetails ?? "@@")),
    "el detalle entra al INVENTARIO que ve la IA",
  );

  // Tope de 4 fotos: 2 más entran, la quinta no.
  const more = [1, 2, 3].map(() => `garments/${user.id}/${randomUUID()}.png`);
  for (const [i, p] of more.entries()) await upload(p, dressPng(i % 2 === 1, 10 * (i + 1)));
  await addPhoto(db, storage, user.id, id, { photoPath: more[0] });
  const four = await addPhoto(db, storage, user.id, id, { photoPath: more[1] });
  const fifth = await addPhoto(db, storage, user.id, id, { photoPath: more[2] }).then(
    () => "aceptada",
    (e: { status?: number }) => e.status,
  );
  check(
    four.extraPhotos.length === 3 &&
      four.extraPhotos.every((p) => p.url && p.thumbUrl) &&
      fifth === 409,
    `tope de 4 fotos (la quinta: ${fifth})`,
  );
  check(four.tagStatus === "PENDING", "agregar una foto la manda a etiquetar de nuevo");
  const reused = await addPhoto(db, storage, user.id, id, { photoPath: front }).then(
    () => "aceptada",
    (e: { status?: number }) => e.status,
  );
  check(reused !== "aceptada", "no se puede agregar una foto que ya es de una prenda");

  const removed = await removePhoto(db, storage, user.id, id, { photoPath: more[0] });
  check(
    removed.extraPhotoPaths.length === 2 && !(await storage.objectExists(more[0]!)),
    "quitar una foto la borra de Storage",
  );

  await db.garment.update({
    where: { id },
    data: { cutoutPath: `garments/${user.id}/x.webp`, cutoutStatus: "READY" },
  });
  const swapped = await setMainPhoto(db, storage, user.id, id, { photoPath: backP });
  check(
    swapped.photoUrl !== null &&
      (await db.garment.findUniqueOrThrow({ where: { id } })).photoPath === backP &&
      swapped.extraPhotoPaths.includes(front) &&
      swapped.cutoutUrl === null &&
      swapped.cutoutStatus === "PENDING",
    "la espalda pasa a principal; el frente queda de extra y el recorte se descarta",
  );

  const all = [backP, front, more[1]!];
  await deleteGarments(db, storage, user.id, { ids: [id] });
  const left = await Promise.all(
    all.flatMap((p) => [p, thumbPathFor(p)]).map((p) => storage.objectExists(p)),
  );
  check(
    left.every((x) => !x),
    "borrar la prenda borra todas sus fotos y miniaturas",
  );
  check(
    (await getGarment(db, storage, user.id, id).catch(() => null)) === null,
    "la prenda ya no existe",
  );
} finally {
  await storage
    .deleteObjects(await storage.listUserObjects("garments", user.id))
    .catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: varias fotos por prenda");

/**
 * Nombre de la prenda y borrado para siempre (pedido del 2026-12-26: duplicadas que no se podían
 * borrar). Contra la base y Storage reales, sin IA. Usuarios temporales, se borran al final.
 *
 *   corepack pnpm --filter @pv/api smoke:garment-delete
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { thumbPathFor } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { deleteGarments } from "../src/modules/garments/delete.ts";
import { createGarments, updateGarment } from "../src/modules/garments/service.ts";
import { ensureOutfit, recordWear } from "../src/modules/outfits/outfits.ts";
import { shirtPng } from "./lib/shirtPng.ts";

process.env.TAG_ON_CREATE = "off"; // que el worker de Render no las etiquete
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

const user = await db.user.create({ data: { authId: `smoke-gdel-${randomUUID()}` } });
const other = await db.user.create({ data: { authId: `smoke-gdel-${randomUUID()}` } });
try {
  // 3 camisetas con foto y miniatura reales, C1..C3 (importadas con su código para no depender de la IA).
  const paths = [1, 2, 3].map(() => `garments/${user.id}/${randomUUID()}.png`);
  for (const p of [...paths, ...paths.map(thumbPathFor)]) {
    const { signedUploadUrl } = await storage.createSignedUpload(p);
    await fetch(signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": p.endsWith(".webp") ? "image/webp" : "image/png" },
      body: new Uint8Array(shirtPng([200, 200, 200])),
    });
  }
  const created = await createGarments(db, storage, user.id, {
    items: paths.map((photoPath, i) => ({
      photoPath,
      category: "TOP",
      code: `C${i + 1}`,
      name: i === 0 ? "  Camisa de la boda  " : "",
    })),
  });
  const ids = created.map((r) => (r.ok ? r.garment.id : ""));
  const g1 = created[0]!;
  check(
    created.every((r) => r.ok) && g1.ok && g1.garment.name === "Camisa de la boda",
    "crear con nombre (recortado) y sin nombre",
  );
  const edited = await updateGarment(db, storage, user.id, ids[1]!, { name: "Duplicada" });
  const cleared = await updateGarment(db, storage, user.id, ids[0]!, { name: "" });
  check(edited.name === "Duplicada" && cleared.name === null, "editar y quitar el nombre");

  // C1+C2 en una pinta usada hoy; alerta en C3.
  const rows = await db.garment.findMany({
    where: { id: { in: ids } },
    select: { id: true, code: true, category: true },
  });
  const pick = (code: string) => {
    const g = rows.find((r) => r.code === code)!;
    return { id: g.id, code: g.code!, category: g.category! };
  };
  const o = await ensureOutfit(db, user.id, [pick("C1"), pick("C2")], { origin: "MANUAL" });
  const wear = await recordWear(db, user.id, { outfitId: o.id, garmentIds: [ids[0]!, ids[1]!] });
  await db.alert.create({ data: { userId: user.id, garmentId: ids[2]!, type: "ROTATE_30D" } });

  const stolen = await deleteGarments(db, storage, other.id, { ids: [ids[0]] });
  check(
    stolen.deleted.length === 0 && (await db.garment.count({ where: { id: ids[0] } })) === 1,
    "nadie borra prendas ajenas",
  );

  const r = await deleteGarments(db, storage, user.id, { ids: [ids[1], ids[2]] });
  check(
    r.deleted.length === 2 && r.codes.sort().join() === "C2,C3",
    `borra C2 y C3 (${r.codes.join(", ")})`,
  );
  check(
    r.outfitsRemoved === 1 && (await db.outfit.count({ where: { id: o.id } })) === 0,
    "la pinta C1+C2 se borra",
  );
  const log = await db.wearLog.findUnique({ where: { id: wear.wearLogId } });
  check(!!log && log.outfitId === null, "el historial de uso se conserva (sin la pinta)");
  check((await db.alert.count({ where: { garmentId: ids[2] } })) === 0, "su alerta se borra");
  const counter = await db.garmentCodeCounter.findUnique({
    where: { userId_prefix: { userId: user.id, prefix: "C" } },
  });
  check(counter?.next === 2, `el contador retrocede: la próxima camiseta será C${counter?.next}`);
  const gone = await Promise.all(
    [paths[1]!, paths[2]!, thumbPathFor(paths[1]!), thumbPathFor(paths[2]!)].map((p) =>
      storage.objectExists(p),
    ),
  );
  const kept = await storage.objectExists(paths[0]!);
  check(gone.every((x) => !x) && kept, "foto y miniatura borradas de Storage; la de C1 sigue");
  check((await db.garment.count({ where: { userId: user.id } })) === 1, "queda solo C1");
} finally {
  for (const u of [user, other]) {
    await storage
      .deleteObjects(await storage.listUserObjects("garments", u.id))
      .catch(() => undefined);
    await db.user.delete({ where: { id: u.id } });
  }
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: nombre de prenda y borrado");

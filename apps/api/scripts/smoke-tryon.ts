/**
 * Fase 6 (probador con tu foto) contra la base y Storage reales, con un proveedor SIMULADO
 * (devuelve una imagen dibujada; no llama a fal.ai ni usa fotos de personas). Usuario temporal.
 * - apagado por defecto; activarlo exige proveedor; sin foto de cuerpo no hace nada;
 * - viste en orden (abajo → arriba → chaqueta), guarda en el bucket privado tryon, cuenta costo;
 * - caché por (pinta, foto); topes por día y por mes; no repite uno interrumpido;
 * - borrar la foto de cuerpo borra sus imágenes.
 *
 *   corepack pnpm --filter @pv/api smoke:tryon
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { deleteBodyPhoto } from "../src/modules/body-photos/service.ts";
import { ensureOutfit } from "../src/modules/outfits/outfits.ts";
import type { TryOnProvider } from "../src/modules/tryon/provider.ts";
import {
  getSettings,
  prefetchTryOns,
  renderTryOn,
  requestTryOn,
  tryOnViews,
  updateSettings,
  type TryOnDeps,
} from "../src/modules/tryon/tryon.ts";
import { figurePng, shirtPng } from "./lib/shirtPng.ts";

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

const calls: { model: string; garment: string; category: string }[] = [];
const result = `data:image/png;base64,${figurePng("body").toString("base64")}`;
const fake: TryOnProvider = {
  name: "simulado",
  costPerCallUsd: 0.075,
  async render(model, garment, category) {
    calls.push({ model, garment, category });
    return result;
  },
};
const deps: TryOnDeps = { db, storage, provider: () => fake };
const noProvider: TryOnDeps = { db, storage, provider: () => null };

const user = await db.user.create({
  data: { authId: `smoke-tryon-${randomUUID()}`, onboardedAt: new Date() },
});

async function upload(bucket: string, png: Buffer) {
  const path = `${bucket}/${user.id}/${randomUUID()}.png`;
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
  const garments: Record<string, { id: string; code: string; category: GarmentCategory }> = {};
  const add = async (code: string, category: GarmentCategory, rgb: [number, number, number]) => {
    const g = await db.garment.create({
      data: {
        userId: user.id,
        code,
        category,
        primaryColor: "x",
        photoPath: await upload("garments", shirtPng(rgb, code.length)),
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
    garments[code] = { id: g.id, code, category };
  };
  await add("C1", "TOP", [240, 240, 240]);
  await add("C2", "TOP", [30, 30, 30]);
  await add("P1", "BOTTOM", [40, 60, 120]);
  await add("Ch1", "OUTERWEAR", [190, 150, 100]);
  await add("Z1", "SHOES", [250, 250, 250]);
  const outfit = async (codes: string[]) =>
    (
      await ensureOutfit(
        db,
        user.id,
        codes.map((c) => garments[c]!),
        { origin: "MANUAL" },
      )
    ).id;
  const o1 = await outfit(["C1", "P1", "Ch1", "Z1"]);
  const o2 = await outfit(["C2", "P1", "Z1"]);

  // ── Apagado por defecto ──
  check((await requestTryOn(deps, user.id, o1)).status === "off", "apagado por defecto");
  const noKey = await updateSettings(noProvider, user.id, { enabled: true }).catch(
    (e: Error) => e.message,
  );
  check(typeof noKey === "string", "sin proveedor configurado no se puede activar");
  const s1 = await updateSettings(deps, user.id, { enabled: true });
  check(s1.enabled && !s1.hasBodyPhoto, "activado, pero falta la foto de cuerpo");
  check(
    (await requestTryOn(deps, user.id, o1)).status === "no_body",
    "sin foto de cuerpo no hace nada",
  );

  // ── Foto de cuerpo (maniquí dibujado) ──
  const bodyPath = await upload("body-photos", figurePng("body"));
  const body = await db.bodyPhoto.create({
    data: { userId: user.id, type: "BODY_FRONT", storagePath: bodyPath, isPrimary: true },
  });

  // ── Generar ──
  const r1 = await requestTryOn(deps, user.id, o1);
  check(r1.status === "PENDING" && "id" in r1, "pide la imagen (queda en cola)");
  const id1 = "id" in r1 ? r1.id : "";
  await renderTryOn(deps, id1);
  const row = await db.tryOnImage.findUniqueOrThrow({ where: { id: id1 } });
  check(row.status === "READY", "la imagen queda lista");
  check(
    calls.map((c) => c.category).join(",") === "bottoms,tops,tops",
    `viste en orden pantalón → camisa → chaqueta (${calls.map((c) => c.category).join(",")})`,
  );
  check(
    calls[0]!.model.startsWith("https://") && calls[1]!.model === result,
    "encadena sobre el resultado anterior",
  );
  check(
    calls.every((c) => c.garment.startsWith("https://")),
    "las prendas van por URL firmada",
  );
  check(!!row.storagePath?.startsWith(`tryon/${user.id}/`), "se guarda en el bucket privado tryon");
  check(Number(row.costUsd) === 0.225, `cuenta el costo (3 × 0,075 = ${Number(row.costUsd)})`);
  const views = await tryOnViews(deps, user.id, [o1]);
  const url = views.get(o1)?.url;
  check(!!url && (await fetch(url!)).ok, "la tarjeta recibe una URL firmada que abre");

  // ── Caché ──
  const n = calls.length;
  const again = await requestTryOn(deps, user.id, o1);
  check(again.status === "READY" && calls.length === n, "la misma pinta no se vuelve a generar");

  // ── Interrumpido: no se repite solo ──
  const r2 = await requestTryOn(deps, user.id, o2);
  const id2 = "id" in r2 ? r2.id : "";
  await db.tryOnImage.update({ where: { id: id2 }, data: { status: "PROCESSING" } });
  await renderTryOn(deps, id2).catch(() => undefined);
  const r2row = await db.tryOnImage.findUniqueOrThrow({ where: { id: id2 } });
  check(r2row.status === "ERROR" && calls.length === n, "uno interrumpido no se cobra dos veces");

  // ── Topes ──
  await db.user.update({ where: { id: user.id }, data: { dailyTryOnLimit: 2 } });
  const o3 = await outfit(["C2", "P1", "Ch1"]);
  check((await requestTryOn(deps, user.id, o3)).status === "daily_limit", "respeta el tope diario");
  await db.user.update({ where: { id: user.id }, data: { dailyTryOnLimit: 15 } });
  process.env.TRYON_MONTHLY_USD = "0.3";
  check(
    (await requestTryOn(deps, user.id, o3)).status === "month_limit",
    "respeta el tope del mes",
  );
  delete process.env.TRYON_MONTHLY_USD;
  const s2 = await getSettings(deps, user.id);
  check(
    s2.usedToday === 2 && s2.monthUsd === 0.23,
    `cuenta uso del día y del mes (${s2.usedToday}, ${s2.monthUsd} USD)`,
  );

  // ── Pregeneración de las siguientes ──
  await prefetchTryOns(deps, user.id, [o1, o3]);
  const pre = await db.tryOnImage.count({ where: { userId: user.id, outfitId: o3 } });
  check(pre === 1, "pregenera las próximas tarjetas");

  // ── Borrar la foto de cuerpo ──
  const stored = row.storagePath!;
  await deleteBodyPhoto(db, storage, user.id, body.id);
  check(
    (await db.tryOnImage.count({ where: { userId: user.id } })) === 0 &&
      !(await storage.objectExists(stored)),
    "borrar la foto de cuerpo borra sus imágenes",
  );
} finally {
  for (const b of ["garments", "body-photos", "tryon"]) {
    const paths = await storage.listUserObjects(b, user.id).catch(() => []);
    if (paths.length) await storage.deleteObjects(paths).catch(() => undefined);
  }
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: probador con tu foto (proveedor simulado)");

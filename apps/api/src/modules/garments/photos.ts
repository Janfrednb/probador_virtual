import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { MAX_GARMENT_PHOTOS, isOwnedStoragePath, parseStoragePath, thumbPathFor } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { enqueueTag, getGarment } from "./service.ts";

/**
 * Varias fotos por prenda (pedido del 2026-12-26: vestidos y blusas con espalda distinta).
 * La principal es `photoPath` (grilla, recorte, código); las demás van en `extraPhotoPaths`
 * (hasta MAX_GARMENT_PHOTOS en total). El etiquetado mira todas, así que cualquier cambio de
 * fotos vuelve a etiquetar; lo que la persona corrigió a mano no se pisa (tagUpdate).
 */
const PathSchema = z.object({ photoPath: z.string().min(1).max(200) }).strict();

function parse(raw: unknown) {
  const body = PathSchema.safeParse(raw);
  if (!body.success) throw badRequest("Foto inválida");
  return body.data.photoPath;
}

async function load(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Prenda no encontrada");
  const g = await db.garment.findFirst({
    where: { id, userId },
    select: { id: true, status: true, photoPath: true, extraPhotoPaths: true, cutoutPath: true },
  });
  if (!g) throw notFound("Prenda no encontrada");
  return g;
}

/** Foto subida por esta persona al bucket de prendas, que no sea de otra prenda. */
export async function assertUsablePhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  path: string,
) {
  if (!isOwnedStoragePath(path, userId, "garments") || parseStoragePath(path)?.isThumb)
    throw badRequest("La foto no pertenece a tu cuenta");
  const used = await db.garment.count({
    where: { userId, OR: [{ photoPath: path }, { extraPhotoPaths: { has: path } }] },
  });
  if (used > 0) throw new HttpError(409, "photo_in_use", "Esa foto ya es de una prenda");
  if (!(await storage.objectExists(path).catch(() => false)))
    throw badRequest("La foto no se terminó de subir");
}

/** Vuelve a etiquetar con las fotos nuevas (salvo vendidas/regaladas, o en los smokes). */
async function retag(db: PrismaClient, userId: string, g: { id: string; status: string }) {
  if (g.status === "SOLD" || g.status === "GIVEN") return;
  await db.garment.update({ where: { id: g.id }, data: { tagStatus: "PENDING" } });
  if (process.env.TAG_ON_CREATE !== "off") await enqueueTag(db, userId, g.id).catch(console.error);
}

/** POST /v1/garments/:id/photos { photoPath }: agrega una foto (espalda, detalle). */
export async function addPhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  raw: unknown,
) {
  const path = parse(raw);
  const g = await load(db, userId, id);
  if (1 + g.extraPhotoPaths.length >= MAX_GARMENT_PHOTOS)
    throw new HttpError(409, "too_many_photos", `Máximo ${MAX_GARMENT_PHOTOS} fotos por prenda`);
  await assertUsablePhoto(db, storage, userId, path);
  await db.garment.update({
    where: { id },
    data: { extraPhotoPaths: { push: path } },
  });
  await retag(db, userId, g);
  return getGarment(db, storage, userId, id);
}

/** POST /v1/garments/:id/photos/remove { photoPath }: quita una foto extra (no la principal). */
export async function removePhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  raw: unknown,
) {
  const path = parse(raw);
  const g = await load(db, userId, id);
  if (path === g.photoPath)
    throw badRequest("La foto principal no se quita: elige otra como principal primero");
  if (!g.extraPhotoPaths.includes(path)) throw notFound("Esa foto no es de esta prenda");
  await db.garment.update({
    where: { id },
    data: { extraPhotoPaths: g.extraPhotoPaths.filter((p) => p !== path) },
  });
  await storage.deleteObjects([path, thumbPathFor(path)]).catch(() => undefined);
  await retag(db, userId, g);
  return getGarment(db, storage, userId, id);
}

/**
 * POST /v1/garments/:id/photos/main { photoPath }: una foto extra pasa a ser la principal
 * (la de la grilla). El recorte era de la principal anterior: se descarta.
 */
export async function setMainPhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  raw: unknown,
) {
  const path = parse(raw);
  const g = await load(db, userId, id);
  if (path === g.photoPath) return getGarment(db, storage, userId, id);
  if (!g.extraPhotoPaths.includes(path)) throw notFound("Esa foto no es de esta prenda");
  await db.garment.update({
    where: { id },
    data: {
      photoPath: path,
      extraPhotoPaths: g.extraPhotoPaths.map((p) => (p === path ? g.photoPath : p)),
      cutoutPath: null,
      cutoutStatus: "PENDING",
    },
  });
  if (g.cutoutPath) await storage.deleteObjects([g.cutoutPath]).catch(() => undefined);
  await retag(db, userId, g);
  return getGarment(db, storage, userId, id);
}

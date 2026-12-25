import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { getGarment } from "./service.ts";

/**
 * 2.6 Recorte sin fondo. Lo hace el celular (gratis, en el navegador) y lo sube a
 * garments/{userId}/…; aquí solo se registra. Estados de cutoutStatus:
 * PENDING = sin intentar · READY = hay recorte · ERROR = falló o la persona lo quitó
 * (no se vuelve a intentar solo; el botón de la prenda sí puede reintentarlo).
 * Si no hay recorte, todo sigue usando la foto original.
 */
const CutoutSchema = z.union([
  z.object({ cutoutPath: z.string().min(1).max(300) }).strict(),
  z.object({ failed: z.literal(true) }).strict(),
]);

export async function setCutout(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  raw: unknown,
) {
  if (!z.uuid().safeParse(id).success) throw notFound("Prenda no encontrada");
  const body = CutoutSchema.safeParse(raw);
  if (!body.success) throw badRequest("Recorte inválido");
  const g = await db.garment.findFirst({ where: { id, userId }, select: { cutoutPath: true } });
  if (!g) throw notFound("Prenda no encontrada");

  if ("failed" in body.data) {
    // Si ya había un recorte bueno, un intento fallido no lo borra.
    if (!g.cutoutPath) await db.garment.update({ where: { id }, data: { cutoutStatus: "ERROR" } });
  } else {
    const path = body.data.cutoutPath;
    if (!path.startsWith(`garments/${userId}/`) || !/\.(png|webp)$/.test(path))
      throw badRequest("Recorte inválido");
    await db.garment.update({ where: { id }, data: { cutoutPath: path, cutoutStatus: "READY" } });
    if (g.cutoutPath && g.cutoutPath !== path)
      await storage.deleteObjects([g.cutoutPath]).catch(() => undefined);
  }
  return getGarment(db, storage, userId, id);
}

/** DELETE /v1/garments/:id/cutout → vuelve a la foto original. */
export async function removeCutout(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound("Prenda no encontrada");
  const g = await db.garment.findFirst({ where: { id, userId }, select: { cutoutPath: true } });
  if (!g) throw notFound("Prenda no encontrada");
  await db.garment.update({ where: { id }, data: { cutoutPath: null, cutoutStatus: "ERROR" } });
  if (g.cutoutPath) await storage.deleteObjects([g.cutoutPath]).catch(() => undefined);
  return getGarment(db, storage, userId, id);
}

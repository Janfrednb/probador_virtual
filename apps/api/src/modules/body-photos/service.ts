




















































































































































































































import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BODY_PHOTO_TYPES, isOwnedStoragePath, parseStoragePath } from "@pv/shared";
import { badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";

/** Las fotos de cuerpo y cara se firman por poco tiempo (diseño 1.5): 10 min. */
const READ_TTL_SEC = 600;

export const SaveBodyPhotoSchema = z
  .object({
    type: z.enum(BODY_PHOTO_TYPES),
    storagePath: z.string().max(200),
  })
  .strict();

const SELECT = { id: true, type: true, storagePath: true, isPrimary: true, takenAt: true } as const;

/** Una foto vigente por tipo, con URL firmada de 10 min. */
export async function listBodyPhotos(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.bodyPhoto.findMany({
    where: { userId },
    select: SELECT,
    orderBy: { takenAt: "desc" },
  });
  const urls = rows.length
    ? await storage.createSignedReadUrls(
        rows.map((r) => r.storagePath),
        READ_TTL_SEC,
      )
    : new Map();
  return rows.map(({ storagePath, ...r }) => ({
    ...r,
    url: (urls.get(storagePath) as string | undefined) ?? null,
  }));
}

/**
 * Guarda la foto de un tipo. Si ya había una de ese tipo, la reemplaza: borra la fila
 * y luego el archivo en Storage (si el borrado del archivo falla, la foto nueva igual queda).
 */
export async function saveBodyPhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  raw: unknown,
) {
  const { type, storagePath } = SaveBodyPhotoSchema.parse(raw);
  if (
    !isOwnedStoragePath(storagePath, userId, "body-photos") ||
    parseStoragePath(storagePath)?.isThumb
  ) {
    throw badRequest("La foto no pertenece a tu cuenta");
  }
  if (!(await storage.objectExists(storagePath)))
    throw badRequest("La foto no se terminó de subir");

  const { created, replaced } = await db.$transaction(
    async (tx) => {
      const old = await tx.bodyPhoto.findMany({
        where: { userId, type },
        select: { id: true, storagePath: true },
      });
      const stale = old.filter((o) => o.storagePath !== storagePath);
      if (stale.length)
        await tx.bodyPhoto.deleteMany({ where: { id: { in: stale.map((o) => o.id) } } });
      const same = old.find((o) => o.storagePath === storagePath);
      const created = same
        ? await tx.bodyPhoto.findUniqueOrThrow({ where: { id: same.id }, select: SELECT })
        : await tx.bodyPhoto.create({
            // La de cuerpo de frente es la base del probador (F3/F6).
            data: { userId, type, storagePath, isPrimary: type === "BODY_FRONT" },
            select: SELECT,
          });
      return { created, replaced: stale.map((o) => o.storagePath) };
    },
    { maxWait: 10_000, timeout: 15_000 },
  );

  if (replaced.length)
    await storage
      .deleteObjects(replaced)
      .catch((e) => console.error("No se borró la foto anterior", e));
  const url =
    (await storage.createSignedReadUrls([created.storagePath], READ_TTL_SEC)).get(
      created.storagePath,
    ) ?? null;
  return {
    id: created.id,
    type: created.type,
    isPrimary: created.isPrimary,
    takenAt: created.takenAt,
    url,
    replaced: replaced.length > 0,
  };
}

export async function deleteBodyPhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound("Foto no encontrada");
  const photo = await db.bodyPhoto.findFirst({
    where: { id, userId },
    select: { id: true, storagePath: true },
  });
  if (!photo) throw notFound("Foto no encontrada");
  await db.bodyPhoto.delete({ where: { id: photo.id } });
  await storage.deleteObjects([photo.storagePath]);
}

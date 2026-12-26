import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { parseCode, thumbPathFor } from "@pv/shared";
import { badRequest } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { TAG_JOB } from "./tagging.ts";

export const MAX_DELETE = 50;
const DeleteSchema = z.object({ ids: z.array(z.uuid()).min(1).max(MAX_DELETE) }).strict();

/**
 * Borra prendas para siempre (p. ej. subidas duplicadas). Distinto de "vendida/regalada", que
 * las conserva para el historial. Se van con ellas:
 * - las pintas que las incluían (quedarían incompletas); el historial de uso queda sin la pinta;
 * - sus alertas y su etiquetado pendiente;
 * - la foto, la miniatura y el recorte en Storage.
 * Si eran los últimos códigos de su categoría, el contador retrocede y el siguiente código
 * nuevo reutiliza el número (no quedan huecos por subir algo repetido).
 */
export async function deleteGarments(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  raw: unknown,
) {
  const body = DeleteSchema.safeParse(raw);
  if (!body.success) throw badRequest(`Elige entre 1 y ${MAX_DELETE} prendas`);
  const ids = [...new Set(body.data.ids)];

  const result = await db.$transaction(async (tx) => {
    const garments = await tx.garment.findMany({
      where: { userId, id: { in: ids } },
      select: { id: true, code: true, photoPath: true, extraPhotoPaths: true, cutoutPath: true },
    });
    if (garments.length === 0) return { garments, outfits: 0 };
    const mine = garments.map((g) => g.id);

    const items = await tx.outfitItem.findMany({
      where: { garmentId: { in: mine } },
      select: { outfitId: true },
    });
    const outfitIds = [...new Set(items.map((i) => i.outfitId))];
    const { count: outfits } = await tx.outfit.deleteMany({
      where: { userId, id: { in: outfitIds } },
    });
    await tx.alert.deleteMany({ where: { userId, garmentId: { in: mine } } });
    await tx.job.deleteMany({
      where: { key: { in: mine.map((id) => `${TAG_JOB}:${id}`) }, status: "PENDING" },
    });
    await tx.garment.deleteMany({ where: { userId, id: { in: mine } } });

    // Contadores: next = (mayor número que queda en esa categoría) + 1, nunca hacia arriba.
    const prefixes = new Set(garments.flatMap((g) => (g.code ? [parseCode(g.code)!.prefix] : [])));
    if (prefixes.size > 0) {
      const left = await tx.garment.findMany({
        where: { userId, code: { not: null } },
        select: { code: true },
      });
      for (const prefix of prefixes) {
        const max = Math.max(
          0,
          ...left
            .map((g) => parseCode(g.code!))
            .flatMap((c) => (c?.prefix === prefix ? [c.n] : [])),
        );
        await tx.garmentCodeCounter.updateMany({
          where: { userId, prefix, next: { gt: max + 1 } },
          data: { next: max + 1 },
        });
      }
    }
    return { garments, outfits };
  });

  const paths = result.garments.flatMap((g) => [
    ...[g.photoPath, ...g.extraPhotoPaths].flatMap((p) => [p, thumbPathFor(p)]),
    ...(g.cutoutPath ? [g.cutoutPath] : []),
  ]);
  if (paths.length > 0)
    await storage.deleteObjects(paths).catch((err: unknown) => {
      // La prenda ya no existe; un archivo huérfano no debe hacer fallar el borrado.
      console.warn(JSON.stringify({ event: "garment_delete_storage", error: String(err) }));
    });
  return {
    deleted: result.garments.map((g) => g.id),
    codes: result.garments.flatMap((g) => (g.code ? [g.code] : [])),
    outfitsRemoved: result.outfits,
  };
}

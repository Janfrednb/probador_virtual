import type { PrismaClient } from "@prisma/client";
import type { GarmentCategory } from "@pv/shared";
import { reserveNextCode } from "./codes.ts";

/**
 * DRAFT → ACTIVE con el siguiente código de la categoría (2.5). Lo llaman la IA (si la
 * categoría cuadra), el usuario al confirmar, y el etiquetado cuando se rinde (para no
 * dejar la prenda bloqueada). Si ya no está en DRAFT no hace nada: devuelve false.
 */
export async function activateGarment(
  db: PrismaClient,
  garmentId: string,
  category: GarmentCategory,
): Promise<boolean> {
  return db.$transaction(
    async (tx) => {
      // FOR UPDATE: dos activaciones simultáneas de la misma prenda no gastan dos códigos.
      const rows = await tx.$queryRaw<{ userId: string; status: string }[]>`
        SELECT "userId", "status"::text AS status FROM "Garment" WHERE "id" = ${garmentId}::uuid FOR UPDATE`;
      const g = rows[0];
      if (!g || g.status !== "DRAFT") return false;
      const code = await reserveNextCode(tx, g.userId, category);
      await tx.garment.update({
        where: { id: garmentId },
        data: { code, category, status: "ACTIVE", statusChangedAt: new Date() },
      });
      return true;
    },
    { maxWait: 10_000, timeout: 15_000 },
  );
}

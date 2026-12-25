import type { Prisma, PrismaClient } from "@prisma/client";
import { CATEGORY_PREFIX, parseCode, type GarmentCategory } from "@pv/shared";
import { badRequest } from "../../lib/errors.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Reserva el siguiente código para la categoría (C15, P5...).
 * Un único INSERT ... ON CONFLICT ... RETURNING es atómico en Postgres:
 * dos altas simultáneas nunca obtienen el mismo número. Los números no se reutilizan.
 */
export async function reserveNextCode(
  db: Db,
  userId: string,
  category: GarmentCategory,
): Promise<string> {
  const prefix = CATEGORY_PREFIX[category];
  const rows = await db.$queryRaw<{ n: number }[]>`
    INSERT INTO "GarmentCodeCounter" ("userId", "prefix", "next")
    VALUES (${userId}::uuid, ${prefix}, 2)
    ON CONFLICT ("userId", "prefix")
    DO UPDATE SET "next" = "GarmentCodeCounter"."next" + 1
    RETURNING ("next" - 1)::int AS n`;
  const n = rows[0]?.n;
  if (!n) throw new Error("No se pudo reservar el código");
  return `${prefix}${n}`;
}

/**
 * Para importar códigos que ya usas (C14): valida el código, comprueba que coincide con la
 * categoría y sube el contador a max(actual, n + 1) para que el siguiente automático no choque.
 */
export async function claimExistingCode(
  db: Db,
  userId: string,
  category: GarmentCategory,
  rawCode: string,
): Promise<string> {
  const parsed = parseCode(rawCode);
  if (!parsed)
    throw badRequest(`"${rawCode}" no es un código válido (usa C, P, V, Ch, Z o A + número)`);
  if (parsed.category !== category) {
    throw badRequest(`El código ${parsed.prefix}${parsed.n} no corresponde a la categoría elegida`);
  }
  await db.$executeRaw`
    INSERT INTO "GarmentCodeCounter" ("userId", "prefix", "next")
    VALUES (${userId}::uuid, ${parsed.prefix}, ${parsed.n + 1})
    ON CONFLICT ("userId", "prefix")
    DO UPDATE SET "next" = GREATEST("GarmentCodeCounter"."next", EXCLUDED."next")`;
  return `${parsed.prefix}${parsed.n}`;
}

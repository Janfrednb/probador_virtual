import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ARCHIVED_STATUSES, GARMENT_CATEGORIES, type GarmentCategory } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import { reserveNextCode } from "../garments/codes.ts";

/**
 * Categorías propias (pedido antes de la Fase 5): la persona crea las que le faltan
 * ("Buzos tejidos", "Bolsos", "Sandalias") sin tocar código. Cada una tiene un tipo base
 * (arriba, abajo, vestido, chaqueta, zapatos, accesorio): el armado de pintas, los códigos
 * (C, P, V, Ch, Z, A) y la IA siguen funcionando con ese tipo.
 */

export const MAX_CATEGORIES = 40;

const Name = z
  .string()
  .trim()
  .min(2, "Ponle un nombre de al menos 2 letras")
  .max(40, "Máximo 40 letras")
  .transform((s) => s.replace(/\s+/g, " "));

export const CreateCategorySchema = z
  .object({ name: Name, base: z.enum(GARMENT_CATEGORIES) })
  .strict();
export const UpdateCategorySchema = z
  .object({ name: Name.optional(), base: z.enum(GARMENT_CATEGORIES).optional() })
  .strict();

export async function listCategories(db: PrismaClient, userId: string) {
  const rows = await db.closetCategory.findMany({
    where: { userId },
    orderBy: [{ base: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      base: true,
      _count: { select: { garments: { where: { status: { notIn: [...ARCHIVED_STATUSES] } } } } },
    },
  });
  return rows.map(({ _count, ...c }) => ({ ...c, count: _count.garments }));
}

const duplicate = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

export async function createCategory(db: PrismaClient, userId: string, raw: unknown) {
  const parsed = CreateCategorySchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Categoría inválida");
  if ((await db.closetCategory.count({ where: { userId } })) >= MAX_CATEGORIES)
    throw badRequest(`Máximo ${MAX_CATEGORIES} categorías propias`);
  try {
    const c = await db.closetCategory.create({
      data: { userId, ...parsed.data },
      select: { id: true, name: true, base: true },
    });
    return { ...c, count: 0 };
  } catch (err) {
    if (duplicate(err))
      throw new HttpError(409, "duplicate", "Ya tienes una categoría con ese nombre");
    throw err;
  }
}

/**
 * Renombrar o cambiar el tipo base. Si cambia el tipo, sus prendas también cambian de tipo
 * (y de código: P7 → Ch3), porque una categoría tiene un solo tipo.
 */
export async function updateCategory(db: PrismaClient, userId: string, id: string, raw: unknown) {
  const parsed = UpdateCategorySchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Categoría inválida");
  const cat = await own(db, userId, id);
  try {
    await db.closetCategory.update({ where: { id }, data: parsed.data });
  } catch (err) {
    if (duplicate(err))
      throw new HttpError(409, "duplicate", "Ya tienes una categoría con ese nombre");
    throw err;
  }
  let moved = 0;
  if (parsed.data.base && parsed.data.base !== cat.base) {
    const garments = await db.garment.findMany({
      where: { userId, customCategoryId: id },
      select: { id: true },
    });
    for (const g of garments) await changeBaseCategory(db, userId, g.id, parsed.data.base);
    moved = garments.length;
  }
  return { ok: true, moved };
}

/** Borrar la categoría: sus prendas se quedan en el clóset, en su tipo base. */
export async function deleteCategory(db: PrismaClient, userId: string, id: string) {
  await own(db, userId, id);
  await db.closetCategory.delete({ where: { id } });
}

async function own(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Categoría no encontrada");
  const c = await db.closetCategory.findFirst({ where: { id, userId } });
  if (!c) throw notFound("Categoría no encontrada");
  return c;
}

/** La categoría propia, si es de la persona (para crear o mover prendas). */
export async function resolveCustomCategory(db: PrismaClient, userId: string, id: string) {
  const c = await db.closetCategory.findFirst({
    where: { id, userId },
    select: { id: true, base: true },
  });
  if (!c) throw badRequest("Esa categoría no existe");
  return c;
}

/**
 * Cambia el tipo base de una prenda. Si ya tenía código, recibe uno nuevo del nuevo tipo
 * (P7 → Ch3); en borrador solo cambia la categoría elegida. Si la categoría propia era de
 * otro tipo, se le quita.
 */
export async function changeBaseCategory(
  db: PrismaClient,
  userId: string,
  garmentId: string,
  base: GarmentCategory,
): Promise<string | null> {
  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<{ code: string | null; category: string | null }[]>`
        SELECT "code", "category"::text AS category FROM "Garment"
        WHERE "id" = ${garmentId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
      const g = rows[0];
      if (!g) throw notFound("Prenda no encontrada");
      if (g.category === base) return g.code;
      const code = g.code ? await reserveNextCode(tx, userId, base) : null;
      const current = await tx.garment.findUniqueOrThrow({
        where: { id: garmentId },
        select: { customCategory: { select: { base: true } } },
      });
      await tx.garment.update({
        where: { id: garmentId },
        data: {
          category: base,
          ...(code ? { code } : {}),
          ...(current.customCategory && current.customCategory.base !== base
            ? { customCategoryId: null }
            : {}),
        },
      });
      return code ?? g.code;
    },
    { maxWait: 10_000, timeout: 15_000 },
  );
}

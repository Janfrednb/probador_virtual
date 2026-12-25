import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  GARMENT_CATEGORIES,
  MAX_UPLOADS_PER_REQUEST,
  ARCHIVED_STATUSES,
  GARMENT_FITS,
  SETTABLE_STATUSES,
  isOwnedStoragePath,
  parseCode,
  parseStoragePath,
  thumbPathFor,
  type GarmentCategory,
} from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { claimExistingCode, reserveNextCode } from "./codes.ts";
import { enqueue } from "../jobs/queue.ts";
import { TAG_JOB } from "./tagging.ts";

export const CreateGarmentsSchema = z.object({
  items: z
    .array(
      z.object({
        photoPath: z.string().max(200),
        category: z.enum(GARMENT_CATEGORIES),
        /** Opcional: importar un código que ya usas (C14). Si no, se asigna el siguiente. */
        code: z.string().trim().max(10).optional(),
      }),
    )
    .min(1)
    .max(MAX_UPLOADS_PER_REQUEST),
});

export const GARMENT_LIST_SELECT = {
  id: true,
  code: true,
  category: true,
  status: true,
  photoPath: true,
  cutoutPath: true,
  tagStatus: true,
  subcategory: true,
  primaryColor: true,
  fit: true,
  brand: true,
  size: true,
  createdAt: true,
} satisfies Prisma.GarmentSelect;

type GarmentRow = Prisma.GarmentGetPayload<{ select: typeof GARMENT_LIST_SELECT }>;

export type CreateResult =
  | { ok: true; created: boolean; garment: GarmentRow }
  | { ok: false; error: { code: string; message: string } };

const fail = (code: string, message: string): CreateResult => ({
  ok: false,
  error: { code, message },
});

/**
 * Crea un lote de prendas a partir de fotos ya subidas. Cada prenda va en su propia
 * transacción: un error en una no afecta a las demás. Reintentar con la misma foto
 * devuelve la prenda ya creada (photoPath es único), así que es seguro repetir la petición.
 * Fase 1: la categoría la elige el usuario, por eso la prenda nace ACTIVE con su código.
 */
export async function createGarments(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  rawInput: unknown,
): Promise<CreateResult[]> {
  const { items } = CreateGarmentsSchema.parse(rawInput);

  // Comprobaciones baratas primero, en paralelo.
  const seen = new Set<string>();
  const precheck = await Promise.all(
    items.map(async (item): Promise<CreateResult | null> => {
      if (
        !isOwnedStoragePath(item.photoPath, userId, "garments") ||
        parseStoragePath(item.photoPath)?.isThumb
      ) {
        return fail("invalid_path", "La foto no pertenece a tu cuenta");
      }
      if (seen.has(item.photoPath)) return fail("duplicate_in_batch", "Foto repetida en el lote");
      seen.add(item.photoPath);
      if (item.code) {
        const parsed = parseCode(item.code);
        if (!parsed) return fail("invalid_code", `"${item.code}" no es un código válido`);
        if (parsed.category !== item.category) {
          return fail(
            "code_category_mismatch",
            `${parsed.prefix}${parsed.n} no corresponde a la categoría elegida`,
          );
        }
      }
      return null;
    }),
  );

  // Fotos ya convertidas en prenda (reintento): se devuelven tal cual.
  const existing = new Map(
    (
      await db.garment.findMany({
        where: { userId, photoPath: { in: items.map((i) => i.photoPath) } },
        select: GARMENT_LIST_SELECT,
      })
    ).map((g) => [g.photoPath, g]),
  );

  const uploaded = await Promise.all(
    items.map(async (item, i) =>
      precheck[i] || existing.has(item.photoPath)
        ? true
        : storage.objectExists(item.photoPath).catch(() => false),
    ),
  );

  // En orden, una por una: los códigos automáticos salen en el orden de las fotos.
  const results: CreateResult[] = [];
  for (const [i, item] of items.entries()) {
    const pre = precheck[i];
    const prev = existing.get(item.photoPath);
    if (pre) results.push(pre);
    else if (prev) results.push({ ok: true, created: false, garment: prev });
    else if (!uploaded[i]) results.push(fail("not_uploaded", "La foto no se terminó de subir"));
    else results.push(await createOne(db, userId, item));
  }

  // 2.4: cada prenda nueva entra a la cola de etiquetado. Si encolar falla, la prenda ya está
  // creada igual y queda PENDING: "etiquetar pendientes" la recoge después.
  for (const r of results) {
    if (r.ok && r.created) await enqueueTag(db, userId, r.garment.id).catch(console.error);
  }
  return results;
}

export function enqueueTag(db: PrismaClient, userId: string, garmentId: string) {
  return enqueue(db, {
    type: TAG_JOB,
    key: `${TAG_JOB}:${garmentId}`,
    payload: { garmentId },
    userId,
  });
}

/**
 * Encola el etiquetado de las prendas del usuario que no lo tienen (las que ya existían antes
 * de la IA o las que fallaron). Las vendidas y regaladas no se etiquetan.
 */
export async function enqueuePendingTags(db: PrismaClient, userId: string): Promise<number> {
  const pending = await db.garment.findMany({
    where: {
      userId,
      tagStatus: { in: ["PENDING", "ERROR"] },
      status: { notIn: [...ARCHIVED_STATUSES] },
    },
    select: { id: true },
  });
  for (const g of pending) await enqueueTag(db, userId, g.id);
  return pending.length;
}

async function createOne(
  db: PrismaClient,
  userId: string,
  item: { photoPath: string; category: GarmentCategory; code?: string },
): Promise<CreateResult> {
  try {
    const garment = await db.$transaction(
      async (tx) => {
        const code = item.code
          ? await claimExistingCode(tx, userId, item.category, item.code)
          : await reserveNextCode(tx, userId, item.category);
        return tx.garment.create({
          data: {
            userId,
            code,
            category: item.category,
            photoPath: item.photoPath,
            status: "ACTIVE",
            statusChangedAt: new Date(),
          },
          select: GARMENT_LIST_SELECT,
        });
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
    return { ok: true, created: true, garment };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = String((err.meta as { target?: unknown } | undefined)?.target ?? "");
      if (target.includes("photoPath")) {
        // Otra petición simultánea creó la misma prenda.
        const g = await db.garment.findUnique({
          where: { photoPath: item.photoPath },
          select: GARMENT_LIST_SELECT,
        });
        if (g) return { ok: true, created: false, garment: g };
      }
      return fail("code_taken", `Ya tienes una prenda con el código ${item.code ?? ""}`.trim());
    }
    if (err instanceof HttpError) return fail(err.code, err.message);
    console.error(err);
    return fail("internal", "No se pudo crear la prenda");
  }
}

/**
 * Firma las imágenes (1 h). En el listado (`full: false`) solo la miniatura, y la foto
 * completa únicamente si la prenda no tiene miniatura: la respuesta pesa la mitad.
 */
async function withUrls<T extends { photoPath: string; cutoutPath: string | null }>(
  storage: StorageClient,
  rows: T[],
  { full }: { full: boolean },
) {
  const thumbs = rows.map((g) => thumbPathFor(g.photoPath));
  const first = rows.flatMap((g, i) => [
    thumbs[i]!,
    ...(full ? [g.photoPath] : []),
    ...(g.cutoutPath ? [g.cutoutPath] : []),
  ]);
  const urls =
    first.length > 0 ? await storage.createSignedReadUrls(first, 3600) : new Map<string, string>();
  // Prendas sin _t.webp (subidas antes de las miniaturas o si falló): se firma la foto.
  const missing = full ? [] : rows.filter((_, i) => !urls.has(thumbs[i]!)).map((g) => g.photoPath);
  if (missing.length > 0)
    for (const [k, v] of await storage.createSignedReadUrls(missing, 3600)) urls.set(k, v);

  return rows.map(({ photoPath, cutoutPath, ...g }, i) => ({
    ...g,
    thumbUrl: urls.get(thumbs[i]!) ?? null,
    photoUrl: urls.get(photoPath) ?? null,
    cutoutUrl: cutoutPath ? (urls.get(cutoutPath) ?? null) : null,
  }));
}

/**
 * Inventario. Por defecto todo menos vendidas y regaladas (1.13);
 * con `archived` solo esas. Orden: número de código y luego fecha.
 */
export async function listGarments(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  opts: { archived?: boolean } = {},
) {
  const rows = await db.garment.findMany({
    where: {
      userId,
      status: opts.archived ? { in: [...ARCHIVED_STATUSES] } : { notIn: [...ARCHIVED_STATUSES] },
    },
    select: GARMENT_LIST_SELECT,
  });
  rows.sort(
    (a, b) =>
      codeOrder(a.code) - codeOrder(b.code) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return withUrls(storage, rows, { full: false });
}

const DETAIL_OMIT = { aiTags: true, tagHash: true, userId: true } satisfies Prisma.GarmentOmit;

export async function getGarment(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) throw notFound("Prenda no encontrada");
  const g = await db.garment.findFirst({ where: { id, userId }, omit: DETAIL_OMIT });
  if (!g) throw notFound("Prenda no encontrada");
  const [withUrl] = await withUrls(storage, [g], { full: true });
  return withUrl!;
}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable();

/** Campos opcionales del detalle (1.12). Estado y código van por su cuenta (1.13). */
export const UpdateGarmentSchema = z
  .object({
    brand: optText(60),
    size: optText(20),
    priceCop: z.number().int().min(0).max(50_000_000).nullable(),
    purchasedAt: z.iso
      .date()
      .transform((d) => new Date(`${d}T00:00:00Z`))
      .nullable(),
    notes: optText(500),
    subcategory: optText(60),
    primaryColor: optText(40).transform((v) => v?.toLowerCase() ?? null),
    fit: z.enum(GARMENT_FITS).nullable(),
  })
  .partial()
  .strict();

/** Si el usuario corrige color, fit o subcategoría, la IA (F2) ya no los sobreescribe. */
const TAG_FIELDS = ["primaryColor", "fit", "subcategory"] as const;

export async function updateGarment(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  rawInput: unknown,
) {
  const data = UpdateGarmentSchema.parse(rawInput);
  await getGarment(db, storage, userId, id); // 404 si no es suya
  const touchesTags = TAG_FIELDS.some((f) => f in data);
  await db.garment.update({
    where: { id },
    data: { ...data, ...(touchesTags ? { tagsSource: "MANUAL" as const } : {}) },
  });
  return getGarment(db, storage, userId, id);
}

export const SetStatusSchema = z.object({ status: z.enum(SETTABLE_STATUSES) }).strict();

/**
 * Cambia el estado (1.13). statusChangedAt se registra solo si el estado cambia de verdad.
 * Vendida y regalada salen del inventario activo pero la prenda no se borra.
 */
export async function setGarmentStatus(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  rawInput: unknown,
) {
  const { status } = SetStatusSchema.parse(rawInput);
  const g = await getGarment(db, storage, userId, id); // 404 si no es suya
  if (g.status === "DRAFT") throw badRequest("Primero confirma la categoría de la prenda");
  if (g.status !== status) {
    await db.garment.update({ where: { id }, data: { status, statusChangedAt: new Date() } });
  }
  return getGarment(db, storage, userId, id);
}

function codeOrder(code: string | null): number {
  const n = code ? parseCode(code)?.n : undefined;
  return n ?? Number.MAX_SAFE_INTEGER;
}

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  GARMENT_CATEGORIES,
  MAX_GARMENT_PHOTOS,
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
import { activateGarment } from "./activate.ts";
import { claimExistingCode } from "./codes.ts";
import { enqueue } from "../jobs/queue.ts";
import { TAG_JOB } from "./tagging.ts";
import { changeBaseCategory, resolveCustomCategory } from "../categories/categories.ts";

export const CreateGarmentsSchema = z.object({
  items: z
    .array(
      z.object({
        photoPath: z.string().max(200),
        category: z.enum(GARMENT_CATEGORIES),
        /** Categoría propia ("Buzos tejidos"); su tipo base manda sobre `category`. */
        customCategoryId: z.uuid().optional(),
        /** Opcional: importar un código que ya usas (C14). Si no, se asigna el siguiente. */
        code: z.string().trim().max(10).optional(),
        /** Fotos extra de la misma prenda (espalda, detalle): hasta MAX_GARMENT_PHOTOS − 1. */
        extraPhotoPaths: z
          .array(z.string().max(200))
          .max(MAX_GARMENT_PHOTOS - 1)
          .optional(),
        /** Nombre o descripción opcional que pone la persona al subirla. */
        name: z
          .string()
          .trim()
          .max(60)
          .optional()
          .transform((v) => v || undefined),
      }),
    )
    .min(1)
    .max(MAX_UPLOADS_PER_REQUEST),
});

export const GARMENT_LIST_SELECT = {
  id: true,
  code: true,
  name: true,
  category: true,
  customCategoryId: true,
  status: true,
  photoPath: true,
  extraPhotoPaths: true,
  cutoutPath: true,
  cutoutStatus: true,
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
 * 2.5: la prenda nace DRAFT y sin código; la IA revisa la categoría y, si cuadra, la activa
 * con su código (activateGarment). Si no cuadra, el usuario confirma con un toque.
 * Con código importado (C14) el usuario ya decidió: nace ACTIVE con ese código.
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
      for (const p of item.extraPhotoPaths ?? []) {
        if (!isOwnedStoragePath(p, userId, "garments") || parseStoragePath(p)?.isThumb)
          return fail("invalid_path", "La foto no pertenece a tu cuenta");
        if (seen.has(p)) return fail("duplicate_in_batch", "Foto repetida en el lote");
        seen.add(p);
      }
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
        : Promise.all(
            [item.photoPath, ...(item.extraPhotoPaths ?? [])].map((p) =>
              storage.objectExists(p).catch(() => false),
            ),
          ).then((all) => all.every(Boolean)),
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
  // TAG_ON_CREATE=off: lo usan los smokes. La base es compartida con producción y el worker de
  // Render etiquetaría sus prendas temporales (gasta IA y cambia lo que el smoke comprueba).
  if (process.env.TAG_ON_CREATE !== "off") {
    for (const r of results) {
      if (r.ok && r.created) await enqueueTag(db, userId, r.garment.id).catch(console.error);
    }
  }
  return results;
}

export const ConfirmGarmentsSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        category: z.enum(GARMENT_CATEGORIES),
        customCategoryId: z.uuid().nullable().optional(),
      }),
    )
    .min(1)
    .max(100),
});

/**
 * POST /v1/garments/confirm: el usuario confirma la categoría de prendas por confirmar.
 * En orden, una por una: los códigos salen en el orden en que se mandan.
 */
export async function confirmGarments(db: PrismaClient, userId: string, rawInput: unknown) {
  const { items } = ConfirmGarmentsSchema.parse(rawInput);
  const own = new Set(
    (
      await db.garment.findMany({
        where: { userId, id: { in: items.map((i) => i.id) } },
        select: { id: true },
      })
    ).map((g) => g.id),
  );
  const results: { id: string; ok: boolean; code: string | null }[] = [];
  for (const item of items) {
    if (!own.has(item.id)) {
      results.push({ id: item.id, ok: false, code: null });
      continue;
    }
    let category = item.category;
    if (item.customCategoryId) {
      const c = await resolveCustomCategory(db, userId, item.customCategoryId);
      category = c.base;
      await db.garment.update({ where: { id: item.id }, data: { customCategoryId: c.id } });
    } else if (item.customCategoryId === null) {
      await db.garment.update({ where: { id: item.id }, data: { customCategoryId: null } });
    }
    await activateGarment(db, item.id, category);
    // Si la categoría propia era de otro tipo (la IA o el usuario la cambió), se le quita.
    const after = await db.garment.findUniqueOrThrow({
      where: { id: item.id },
      select: { category: true, customCategory: { select: { base: true } } },
    });
    if (after.customCategory && after.customCategory.base !== after.category)
      await db.garment.update({ where: { id: item.id }, data: { customCategoryId: null } });
    const g = await db.garment.findUniqueOrThrow({
      where: { id: item.id },
      select: { code: true },
    });
    results.push({ id: item.id, ok: g.code !== null, code: g.code });
  }
  return results;
}

/** Prendas que esperan que el usuario confirme la categoría, con la sugerencia de la IA. */
export async function listToReview(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.garment.findMany({
    where: { userId, status: "DRAFT", tagStatus: "READY" },
    select: { ...GARMENT_LIST_SELECT, aiTags: true },
    orderBy: { createdAt: "asc" },
  });
  const withUrl = await withUrls(storage, rows, { full: false });
  return withUrl.map(({ aiTags, ...g }) => {
    const t = (aiTags ?? {}) as {
      categoria?: GarmentCategory;
      confianza?: { categoria?: number };
      calidad_foto?: { problemas?: string[] };
    };
    return {
      ...g,
      suggestedCategory: t.categoria ?? null,
      confidence: t.confianza?.categoria ?? null,
      photoProblems: t.calidad_foto?.problemas ?? [],
    };
  });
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
  item: {
    photoPath: string;
    category: GarmentCategory;
    customCategoryId?: string;
    code?: string;
    name?: string;
    extraPhotoPaths?: string[];
  },
): Promise<CreateResult> {
  try {
    if (item.customCategoryId) {
      const c = await resolveCustomCategory(db, userId, item.customCategoryId);
      item = { ...item, category: c.base };
    }
    const garment = await db.$transaction(
      async (tx) => {
        const code = item.code
          ? await claimExistingCode(tx, userId, item.category, item.code)
          : null;
        return tx.garment.create({
          data: {
            userId,
            code,
            category: item.category,
            customCategoryId: item.customCategoryId ?? null,
            photoPath: item.photoPath,
            name: item.name ?? null,
            extraPhotoPaths: item.extraPhotoPaths ?? [],
            status: code ? "ACTIVE" : "DRAFT",
            statusChangedAt: code ? new Date() : null,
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
export async function withUrls<T extends { photoPath: string; cutoutPath: string | null }>(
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
  const { extraPhotoPaths, ...rest } = withUrl!;
  // Fotos extra (espalda, detalle) con su miniatura; si falta la miniatura, la foto.
  const urls =
    extraPhotoPaths.length > 0
      ? await storage.createSignedReadUrls(
          extraPhotoPaths.flatMap((p) => [p, thumbPathFor(p)]),
          3600,
        )
      : new Map<string, string>();
  return {
    ...rest,
    extraPhotoPaths,
    extraPhotos: extraPhotoPaths.map((path) => ({
      path,
      url: urls.get(path) ?? null,
      thumbUrl: urls.get(thumbPathFor(path)) ?? urls.get(path) ?? null,
    })),
  };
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
    name: optText(60),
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
    /** Cambiar de tipo (chaqueta que quedó como pantalón): recibe un código nuevo. */
    category: z.enum(GARMENT_CATEGORIES),
    /** Categoría propia; null la quita. Si es de otro tipo, la prenda cambia de tipo. */
    customCategoryId: z.uuid().nullable(),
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
  const { category, customCategoryId, ...data } = UpdateGarmentSchema.parse(rawInput);
  await getGarment(db, storage, userId, id); // 404 si no es suya
  const touchesTags = TAG_FIELDS.some((f) => f in data);
  await db.garment.update({
    where: { id },
    data: { ...data, ...(touchesTags ? { tagsSource: "MANUAL" as const } : {}) },
  });
  if (customCategoryId) {
    const c = await resolveCustomCategory(db, userId, customCategoryId);
    await changeBaseCategory(db, userId, id, c.base);
    await db.garment.update({ where: { id }, data: { customCategoryId: c.id } });
  } else {
    if (customCategoryId === null)
      await db.garment.update({ where: { id }, data: { customCategoryId: null } });
    if (category) await changeBaseCategory(db, userId, id, category);
  }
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

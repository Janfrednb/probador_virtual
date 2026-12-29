import type { PrismaClient, ShoppingItem } from "@prisma/client";
import { z } from "zod";
import { GARMENT_CATEGORIES, type GarmentCategory } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import {
  BUY_FILTER_SYSTEM,
  BUY_FILTER_VERSION,
  SHOPPING_GAPS_SYSTEM,
  SHOPPING_GAPS_VERSION,
} from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { AiQuotaError, assertAiQuota, colombiaMonthStart } from "../ai/usage.ts";
import { colorFamily } from "../matches/affinity.ts";
import { loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { withThumbs } from "../rotation/urls.ts";
import {
  colombiaYearMonth,
  impactOf,
  planMonths,
  reserveOf,
  type Impact,
  type WishGarment,
} from "./plan.ts";

/**
 * Fase 5 · Compras.
 * - Lista: la IA propone ideas (huecos); el código calcula cuántas pintas nuevas abre cada una
 *   con el clóset de HOY y las reparte por mes sin pasarse del presupuesto (se recalcula en
 *   cada lectura: agregar o vender prendas cambia la lista sola).
 * - "¿Lo compro?": foto o captura → la IA identifica la prenda y opina; las combinaciones,
 *   pintas nuevas y costo por uso los calcula el código.
 */

export interface ShoppingDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

const ACTIVE_LIST = ["SUGGESTED", "PLANNED"] as const;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const toThousand = (n: number) => Math.round(n / 1000) * 1000;
const cleanPrice = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) || n <= 0 ? null : Math.min(10_000_000, toThousand(n));
const clampFormality = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? null : Math.min(5, Math.max(1, Math.round(n)));

const wishOf = (
  i: Pick<ShoppingItem, "category" | "subcategory" | "color" | "formality" | "pattern" | "fabric">,
): WishGarment => ({
  category: i.category,
  subcategory: i.subcategory,
  color: i.color,
  formality: i.formality,
  pattern: i.pattern,
  fabric: i.fabric,
});

async function planContext(db: PrismaClient, userId: string, now: Date) {
  const [garments, { rules }, user, boughtThisMonth] = await Promise.all([
    loadMatchGarments(db, userId),
    loadStyleConstraints(db, userId),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { monthlyBudgetCop: true } }),
    db.shoppingItem.findMany({
      where: { userId, status: "BOUGHT", boughtAt: { gte: colombiaMonthStart(now) } },
      select: { pricePaidCop: true, priceMaxCop: true, priceMinCop: true },
    }),
  ]);
  const spentThisMonthCop = boughtThisMonth.reduce(
    (s, b) => s + (b.pricePaidCop ?? b.priceMaxCop ?? b.priceMinCop ?? 0),
    0,
  );
  return { garments, rules, budgetCop: user.monthlyBudgetCop, spentThisMonthCop };
}

function itemView(i: ShoppingItem, impact: Impact | null) {
  return {
    id: i.id,
    description: i.description,
    category: i.category,
    subcategory: i.subcategory,
    color: i.color,
    priceMinCop: i.priceMinCop,
    priceMaxCop: i.priceMaxCop,
    stores: i.stores,
    why: i.reason,
    source: i.source,
    status: i.status,
    boughtAt: i.boughtAt,
    pricePaidCop: i.pricePaidCop,
    impact: impact && {
      newOutfits: impact.newOutfits,
      improves: impact.improves,
      combinesCount: impact.combinesCount,
      combinesWith: impact.combinesWith,
    },
  };
}

/** GET /v1/shopping → lista repartida por mes, lo que queda aparte y lo comprado. */
export async function listShopping(db: PrismaClient, userId: string, now = new Date()) {
  const ctx = await planContext(db, userId, now);
  const [items, bought, lastIdeas] = await Promise.all([
    db.shoppingItem.findMany({ where: { userId, status: { in: [...ACTIVE_LIST] } } }),
    db.shoppingItem.findMany({
      where: { userId, status: "BOUGHT" },
      orderBy: { boughtAt: "desc" },
      take: 10,
    }),
    db.shoppingItem.findFirst({
      where: { userId, source: "AI" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  const impacts = new Map(items.map((i) => [i.id, impactOf(wishOf(i), ctx.garments, ctx.rules)]));
  const { year, month } = colombiaYearMonth(now);
  const plan = planMonths(
    items.map((i) => ({
      id: i.id,
      score: impacts.get(i.id)!.score,
      priceMinCop: i.priceMinCop,
      priceMaxCop: i.priceMaxCop,
    })),
    { budgetCop: ctx.budgetCop, spentThisMonthCop: ctx.spentThisMonthCop, year, month },
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const view = (id: string) => itemView(byId.get(id)!, impacts.get(id)!);
  return {
    budgetCop: ctx.budgetCop,
    spentThisMonthCop: ctx.spentThisMonthCop,
    months: plan.months
      .filter((m, i) => i === 0 || m.itemIds.length > 0)
      .map((m) => ({
        month: m.month,
        totalCop: m.totalCop,
        availableCop: m.availableCop,
        items: m.itemIds.map((id) => ({ ...view(id), capCop: m.caps[id] ?? null })),
      })),
    apart: plan.unplanned.map((u) => ({ ...view(u.id), reason: u.reason })),
    bought: bought.map((b) => itemView(b, null)),
    ideasAt: lastIdeas?.createdAt ?? null,
    closetSize: ctx.garments.length,
  };
}

// ───────────── Ideas de la IA ─────────────

/** Sin .transform(): se envía como JSON Schema. */
export const GapsSchema = z.object({
  ideas: z.array(
    z.object({
      descripcion: z.string(),
      categoria: z.enum(GARMENT_CATEGORIES),
      subcategoria: z.string(),
      color: z.string(),
      formalidad: z.number(),
      estampado: z.string(),
      tela: z.string().nullable(),
      precio_min_cop: z.number(),
      precio_max_cop: z.number(),
      tiendas: z.array(z.string()),
      por_que: z.string(),
    }),
  ),
});
export type GapsResult = z.infer<typeof GapsSchema>;

/** Ideas limpias: precios redondeados y ordenados, sin repetidas, máximo 8. */
export function sanitizeIdeas(r: GapsResult) {
  const seen = new Set<string>();
  const out = [];
  for (const i of r.ideas) {
    const description = clip(i.descripcion.trim(), 140);
    const key = `${i.categoria}:${description.toLowerCase()}`;
    if (!description || seen.has(key)) continue;
    seen.add(key);
    let min = cleanPrice(i.precio_min_cop);
    let max = cleanPrice(i.precio_max_cop);
    if (min != null && max != null && min > max) [min, max] = [max, min];
    out.push({
      description,
      category: i.categoria,
      subcategory: clip(i.subcategoria.trim(), 60) || null,
      color: clip(i.color.trim().toLowerCase(), 40) || null,
      formality: clampFormality(i.formalidad),
      pattern: clip(i.estampado.trim().toLowerCase(), 30) || "liso",
      fabric: i.tela ? clip(i.tela.trim().toLowerCase(), 40) : null,
      priceMinCop: min ?? max,
      priceMaxCop: max ?? min,
      stores: [...new Set(i.tiendas.map((s) => clip(s.trim(), 30)).filter(Boolean))].slice(0, 3),
      reason: clip(i.por_que.trim(), 240),
    });
    if (out.length >= 8) break;
  }
  return out;
}

const aiError = (err: unknown): never => {
  if (err instanceof AiQuotaError) throw new HttpError(429, "ai_quota", err.message);
  if (err instanceof AiRefusalError)
    throw new HttpError(422, "ai_refused", "La IA no pudo con esta imagen. Prueba con otra.");
  throw err;
};

/** POST /v1/shopping/ideas → la IA propone de nuevo (reemplaza sus ideas pendientes). */
export async function refreshIdeas(deps: ShoppingDeps, userId: string) {
  const { db } = deps;
  const garments = await loadMatchGarments(db, userId);
  if (garments.length < 3)
    throw badRequest("Primero sube y etiqueta algunas prendas para saber qué te falta");
  await assertAiQuota(db, userId);
  const ctx = await buildContext(db, userId);
  const [discarded, kept] = await Promise.all([
    db.shoppingItem.findMany({
      where: { userId, status: "DISCARDED" },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: { description: true },
    }),
    db.shoppingItem.findMany({
      where: { userId, status: { in: [...ACTIVE_LIST] }, source: { not: "AI" } },
      select: { description: true },
    }),
  ]);
  const instruction = [
    "Propón qué comprar.",
    discarded.length
      ? `Ideas que descartó (no las repitas): ${discarded.map((d) => d.description).join("; ")}.`
      : "",
    kept.length
      ? `Ya tiene en su lista (no las repitas): ${kept.map((d) => d.description).join("; ")}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const result = await runStructured(deps.ai(), {
    task: "shopping_gaps",
    promptVersion: SHOPPING_GAPS_VERSION,
    userId,
    system: SHOPPING_GAPS_SYSTEM,
    contextBlocks: ctx.blocks,
    instruction,
    schema: GapsSchema,
    effort: "medium",
    maxTokens: 5000,
  }).catch(aiError);
  const ideas = sanitizeIdeas(result);
  if (ideas.length === 0)
    throw new HttpError(502, "ai_empty", "La IA no propuso nada. Intenta de nuevo.");
  await db.$transaction([
    db.shoppingItem.deleteMany({
      where: { userId, source: "AI", status: { in: [...ACTIVE_LIST] } },
    }),
    db.shoppingItem.createMany({
      data: ideas.map((i, n) => ({ ...i, userId, source: "AI", priority: n + 1 })),
    }),
  ]);
  return listShopping(db, userId);
}

const UpdateItemSchema = z
  .object({
    status: z.enum(["SUGGESTED", "BOUGHT", "DISCARDED"]),
    pricePaidCop: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .strict();

/** PATCH /v1/shopping/items/:id { status, pricePaidCop? } */
export async function updateItem(db: PrismaClient, userId: string, id: string, raw: unknown) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const body = UpdateItemSchema.parse(raw);
  const item = await db.shoppingItem.findFirst({ where: { id, userId } });
  if (!item) throw notFound();
  await db.shoppingItem.update({
    where: { id },
    data:
      body.status === "BOUGHT"
        ? {
            status: "BOUGHT",
            boughtAt: new Date(),
            pricePaidCop: body.pricePaidCop ?? reserveOf(item),
          }
        : { status: body.status, boughtAt: null, pricePaidCop: null },
  });
  return listShopping(db, userId);
}

/** DELETE /v1/shopping/items/:id */
export async function deleteItem(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const { count } = await db.shoppingItem.deleteMany({ where: { id, userId } });
  if (count === 0) throw notFound();
}

// ───────────── ¿Lo compro? ─────────────

const DECISIONS = ["comprar", "comprar_en_descuento", "no_comprar"] as const;
const YES_REGULAR_NO = ["si", "regular", "no"] as const;

export const BuyFilterSchema = z.object({
  calidad_foto: z.object({ ok: z.boolean(), problema: z.string().nullable() }),
  prenda: z.object({
    descripcion: z.string(),
    categoria: z.enum(GARMENT_CATEGORIES),
    subcategoria: z.string(),
    color: z.string(),
    formalidad: z.number(),
    estampado: z.string(),
    tela: z.string().nullable(),
    precio_cop: z.number().nullable(),
    tienda: z.string().nullable(),
  }),
  favorece: z.object({
    color: z.enum(YES_REGULAR_NO),
    fit: z.enum(YES_REGULAR_NO),
    explicacion: z.string(),
  }),
  repite: z.array(z.string()),
  usos_estimados_12m: z.number(),
  supuesto_usos: z.string(),
  decision: z.enum(DECISIONS),
  razon: z.string(),
  precio_objetivo_cop: z.object({ min: z.number(), max: z.number() }).nullable(),
  siguiente_paso: z.string(),
});
export type BuyFilterResult = z.infer<typeof BuyFilterSchema>;

export interface PurchaseCheck {
  ai: BuyFilterResult;
  item: WishGarment & { description: string; priceCop: number | null; store: string | null };
  impact: Impact;
  costPerUseCop: number | null;
  usesPerYear: number;
  /** Lo que queda del presupuesto este mes. */
  remainingThisMonthCop: number;
  /** Idea de la lista que esta prenda cubriría. */
  listMatch: { id: string; description: string } | null;
  decision: (typeof DECISIONS)[number];
  /** Si el código cambió la decisión de la IA, por qué. */
  adjustment: string | null;
}

export const MIN_COMBINES = 3;

/**
 * Lo que el código decide encima de la IA: combina con < 3 prendas → no comprar; si cuesta
 * más de lo que queda este mes, "comprar" baja a "en descuento".
 */
export function finalDecision(
  ai: BuyFilterResult["decision"],
  combinesCount: number,
  priceCop: number | null,
  remainingCop: number,
  partnersAvailable = Infinity,
): { decision: BuyFilterResult["decision"]; adjustment: string | null } {
  // En un clóset chico no se le pide más de lo que hay: con 1 pantalón y 1 par de zapatos, una
  // camiseta solo puede combinar con 2.
  const needed = Math.min(MIN_COMBINES, partnersAvailable);
  if (combinesCount < needed && ai !== "no_comprar")
    return {
      decision: "no_comprar",
      adjustment: `Combina con ${combinesCount === 0 ? "ninguna prenda" : `solo ${combinesCount} prenda${combinesCount === 1 ? "" : "s"}`} de tu clóset: casi no la usarías.`,
    };
  if (ai === "comprar" && priceCop != null && priceCop > remainingCop)
    return {
      decision: "comprar_en_descuento",
      adjustment: `Cuesta más de lo que te queda este mes (${remainingCop.toLocaleString("es-CO")} COP).`,
    };
  return { decision: ai, adjustment: null };
}

const CheckInputSchema = z
  .object({
    photoPaths: z.array(z.string().min(1).max(300)).min(1).max(3),
    priceCop: z.number().int().min(0).max(10_000_000).nullable().optional(),
    store: z.string().trim().max(40).nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

function mediaTypeOf(path: string): "image/webp" | "image/jpeg" | "image/png" {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "image/webp";
}

/** POST /v1/shopping/checks → "¿Lo compro?" (≈ 15-25 s). */
export async function checkPurchase(deps: ShoppingDeps, userId: string, raw: unknown) {
  const { db, storage } = deps;
  const parsed = CheckInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("Falta la foto o captura de la prenda");
  const input = parsed.data;
  if (input.photoPaths.some((p) => !p.startsWith(`evaluations/${userId}/`)))
    throw badRequest("Foto inválida");
  await assertAiQuota(db, userId);
  const ctx = await buildContext(db, userId);
  const images = await Promise.all(
    input.photoPaths.map(async (p) => ({
      mediaType: mediaTypeOf(p),
      base64: Buffer.from(
        await storage.download(p).catch(() => {
          throw badRequest("No se encontró la foto; súbela otra vez");
        }),
      ).toString("base64"),
    })),
  );
  const evaluation = await db.evaluation.create({
    data: {
      userId,
      type: "PURCHASE",
      photoPaths: input.photoPaths,
      input: {
        priceCop: input.priceCop ?? null,
        store: input.store ?? null,
        note: input.note ?? null,
      },
      status: "PROCESSING",
      promptVersion: BUY_FILTER_VERSION,
    },
  });
  const instruction = [
    "¿Vale la pena comprar esta prenda?",
    input.priceCop ? `Precio que vio: ${input.priceCop.toLocaleString("es-CO")} COP.` : "",
    input.store ? `Tienda: ${input.store}.` : "",
    input.note ? `Comentario: ${input.note}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  let ai: BuyFilterResult;
  try {
    ai = await runStructured(deps.ai(), {
      task: "buy_filter",
      promptVersion: BUY_FILTER_VERSION,
      userId,
      system: BUY_FILTER_SYSTEM,
      contextBlocks: ctx.blocks,
      images,
      instruction,
      schema: BuyFilterSchema,
      effort: "medium",
      maxTokens: 3000,
    });
  } catch (err) {
    await db.evaluation.update({ where: { id: evaluation.id }, data: { status: "ERROR" } });
    aiError(err);
    throw err;
  }

  const now = new Date();
  const plan = await planContext(db, userId, now);
  const item = {
    description: clip(ai.prenda.descripcion.trim(), 140),
    category: ai.prenda.categoria,
    subcategory: clip(ai.prenda.subcategoria.trim(), 60) || null,
    color: clip(ai.prenda.color.trim().toLowerCase(), 40) || null,
    formality: clampFormality(ai.prenda.formalidad),
    pattern: clip(ai.prenda.estampado.trim().toLowerCase(), 30) || "liso",
    fabric: ai.prenda.tela ? clip(ai.prenda.tela.trim().toLowerCase(), 40) : null,
    priceCop: input.priceCop ?? cleanPrice(ai.prenda.precio_cop),
    store: input.store ?? (ai.prenda.tienda ? clip(ai.prenda.tienda.trim(), 40) : null),
  };
  const impact = impactOf(item, plan.garments, plan.rules);
  const usesPerYear = Math.max(1, Math.min(365, Math.round(ai.usos_estimados_12m)));
  const remainingThisMonthCop = Math.max(0, plan.budgetCop - plan.spentThisMonthCop);
  const fam = colorFamily(item.color);
  const listRow = await db.shoppingItem.findFirst({
    where: { userId, status: { in: [...ACTIVE_LIST] }, category: item.category },
    orderBy: { priority: "asc" },
    select: { id: true, description: true, color: true },
  });
  const listMatch =
    listRow && fam && colorFamily(listRow.color) === fam
      ? { id: listRow.id, description: listRow.description }
      : null;
  const codes = new Set(plan.garments.map((g) => g.code.toLowerCase()));
  const final = finalDecision(
    ai.decision,
    impact.combinesCount,
    item.priceCop,
    remainingThisMonthCop,
    impact.partnersAvailable,
  );
  const check: PurchaseCheck = {
    ai: {
      ...ai,
      repite: ai.repite.filter((c) => codes.has(c.replace(/\s+/g, "").toLowerCase())),
    },
    item,
    impact,
    costPerUseCop: item.priceCop != null ? Math.round(item.priceCop / usesPerYear) : null,
    usesPerYear,
    remainingThisMonthCop,
    listMatch,
    ...final,
  };
  await db.evaluation.update({
    where: { id: evaluation.id },
    data: {
      status: "READY",
      result: check as unknown as object,
      verdict: final.decision,
    },
  });
  return getCheck(db, storage, userId, evaluation.id);
}

async function ownCheck(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const e = await db.evaluation.findFirst({ where: { id, userId, type: "PURCHASE" } });
  if (!e) throw notFound();
  return e;
}

/** GET /v1/shopping/checks/:id → resultado con fotos y miniaturas de lo que combina. */
export async function getCheck(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
) {
  const e = await ownCheck(db, userId, id);
  const check = e.result as PurchaseCheck | null;
  const codes = check
    ? [...Object.values(check.impact.combinesWith).flat(), ...check.ai.repite]
    : [];
  const rows = codes.length
    ? await db.garment.findMany({
        where: { userId, code: { in: codes } },
        select: { id: true, code: true, category: true, photoPath: true, cutoutPath: true },
      })
    : [];
  const garments = await withThumbs(storage, rows);
  const urls = await storage.createSignedReadUrls(e.photoPaths, 3600);
  const added = await db.shoppingItem.findFirst({
    where: { userId, evaluationId: e.id },
    select: { id: true, status: true },
  });
  return {
    id: e.id,
    status: e.status,
    createdAt: e.createdAt,
    photoUrls: e.photoPaths.map((p) => urls.get(p) ?? null),
    check,
    garments,
    inList: added,
  };
}

/** GET /v1/shopping/checks → últimas consultas. */
export async function listChecks(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.evaluation.findMany({
    where: { userId, type: "PURCHASE", status: "READY" },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const urls = await storage.createSignedReadUrls(
    rows.map((r) => r.photoPaths[0]!),
    3600,
  );
  return rows.map((r) => {
    const c = r.result as PurchaseCheck | null;
    return {
      id: r.id,
      createdAt: r.createdAt,
      decision: r.verdict,
      description: c?.item.description ?? null,
      priceCop: c?.item.priceCop ?? null,
      photoUrl: urls.get(r.photoPaths[0]!) ?? null,
    };
  });
}

const AddCheckSchema = z.object({ bought: z.boolean().default(false) }).strict();

/** POST /v1/shopping/checks/:id/add { bought } → a la lista (o como comprada). */
export async function addCheckToList(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  id: string,
  raw: unknown,
) {
  const { bought } = AddCheckSchema.parse(raw ?? {});
  const e = await ownCheck(db, userId, id);
  const c = e.result as PurchaseCheck | null;
  if (!c) throw badRequest("Esta consulta no tiene resultado");
  const existing = await db.shoppingItem.findFirst({ where: { userId, evaluationId: id } });
  const data = {
    status: bought ? ("BOUGHT" as const) : ("SUGGESTED" as const),
    boughtAt: bought ? new Date() : null,
    pricePaidCop: bought ? c.item.priceCop : null,
  };
  if (existing) await db.shoppingItem.update({ where: { id: existing.id }, data });
  else
    await db.shoppingItem.create({
      data: {
        userId,
        source: "FILTER",
        evaluationId: id,
        description: c.item.description,
        category: c.item.category as GarmentCategory,
        subcategory: c.item.subcategory,
        color: c.item.color,
        formality: c.item.formality,
        pattern: c.item.pattern,
        fabric: c.item.fabric,
        priceMinCop: c.item.priceCop,
        priceMaxCop: c.item.priceCop,
        stores: c.item.store ? [c.item.store] : [],
        reason: c.ai.razon.slice(0, 240),
        priority: 99,
        ...data,
      },
    });
  // Si la compró y cubre una idea de la lista, esa idea ya no hace falta.
  if (bought && c.listMatch)
    await db.shoppingItem.deleteMany({
      where: { id: c.listMatch.id, userId, status: { in: [...ACTIVE_LIST] } },
    });
  return getCheck(db, storage, userId, id);
}

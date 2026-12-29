import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  MATCH_REFILL_AT,
  MatchFiltersSchema,
  SwipeSchema,
  filterKey,
  type MatchFilters,
} from "@pv/shared";
import { badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { withUrls } from "../garments/service.ts";
import { enqueue } from "../jobs/queue.ts";
import { LAYER } from "../outfits/outfits.ts";
import { closetGap } from "./candidates.ts";
import { MATCH_JOB, loadMatchGarments, matchJobKey } from "./generate.ts";
import { defaultTryOnDeps, prefetchTryOns, tryOnViews } from "../tryon/tryon.ts";
import { TASTES_EVERY, refreshSwipeTastes } from "./tastes.ts";

/** Deshacer un voto: hasta 1 hora después (la web lo ofrece 5 s). */
const UNDO_WINDOW_MS = 3_600_000;

export function parseFilters(raw: unknown): MatchFilters {
  const f = MatchFiltersSchema.safeParse(raw ?? {});
  if (!f.success) throw badRequest("Filtros inválidos");
  return f.data;
}

/** Filtros desde la clave guardada (para el SwipeEvent). */
function filtersFromKey(key: string): MatchFilters {
  const [occasion, climate, rain, forgotten] = key.split("|");
  return MatchFiltersSchema.parse({
    ...(occasion && occasion !== "-" ? { occasion } : {}),
    ...(climate && climate !== "-" ? { climate } : {}),
    rain: rain === "lluvia",
    forgotten: forgotten === "olvidadas",
  });
}

const OUTFIT_GARMENTS = {
  items: {
    orderBy: { layer: "asc" },
    select: {
      layer: true,
      garment: {
        select: {
          id: true,
          code: true,
          name: true,
          category: true,
          subcategory: true,
          primaryColor: true,
          status: true,
          photoPath: true,
          cutoutPath: true,
        },
      },
    },
  },
} satisfies Prisma.OutfitSelect;

type OutfitWithGarments = Prisma.OutfitGetPayload<{ select: typeof OUTFIT_GARMENTS }>;

/** Prendas de varias pintas con sus URLs firmadas, ordenadas por capa. */
async function signOutfits(storage: StorageClient, outfits: OutfitWithGarments[]) {
  const unique = new Map(
    outfits.flatMap((o) => o.items.map((i) => [i.garment.id, i.garment] as const)),
  );
  const signed = new Map(
    (await withUrls(storage, [...unique.values()], { full: false })).map((g) => [g.id, g]),
  );
  return (o: OutfitWithGarments) =>
    o.items
      .map((i) => signed.get(i.garment.id)!)
      .sort((a, b) => (LAYER[a.category!] ?? 9) - (LAYER[b.category!] ?? 9))
      .map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        category: g.category,
        subcategory: g.subcategory,
        primaryColor: g.primaryColor,
        thumbUrl: g.thumbUrl ?? g.photoUrl,
        cutoutUrl: g.cutoutUrl,
      }));
}

/** Encola otra tanda para estos filtros (idempotente: una a la vez por pila). */
async function requestBatch(db: PrismaClient, userId: string, filters: MatchFilters) {
  const key = filterKey(filters);
  const deck = await db.matchDeck.findUnique({
    where: { userId_filterKey: { userId, filterKey: key } },
  });
  if (deck && (deck.status === "PENDING" || deck.status === "PROCESSING")) return;
  await db.matchDeck.upsert({
    where: { userId_filterKey: { userId, filterKey: key } },
    update: { status: "PENDING", error: null },
    create: { userId, filterKey: key, status: "PENDING" },
  });
  await enqueue(db, {
    type: MATCH_JOB,
    key: matchJobKey(userId, filters),
    payload: { userId, filters },
    userId,
  });
}

export type DeckStatus = "ready" | "refilling" | "loading" | "exhausted" | "error" | "not_enough";

/**
 * GET /v1/matches?occasion=&climate=&rain=&forgotten= → la pila sin votar de esos filtros.
 * Si quedan MATCH_REFILL_AT o menos, pide otra tanda en segundo plano.
 */
export async function getDeck(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  raw: unknown,
) {
  const filters = parseFilters(raw);
  const key = filterKey(filters);
  const garments = await loadMatchGarments(db, userId);
  const gap = closetGap(garments);
  const body = await db.bodyPhoto.findFirst({
    where: { userId, type: "BODY_FRONT" },
    orderBy: [{ isPrimary: "desc" }, { takenAt: "desc" }],
    select: { storagePath: true },
  });
  const bodyPhotoUrl = body
    ? ((await storage.createSignedReadUrls([body.storagePath], 3600)).get(body.storagePath) ?? null)
    : null;
  if (gap) return { status: "not_enough" as DeckStatus, message: gap, cards: [], bodyPhotoUrl };

  // Tarjetas con alguna prenda que ya no está activa (vendida, para arreglar...) se descartan.
  const active = new Set(garments.map((g) => g.id));
  const rows = await db.matchCard.findMany({
    where: { userId, filterKey: key, swipedAt: null },
    orderBy: { position: "asc" },
    take: 30,
    select: {
      id: true,
      outfitId: true,
      name: true,
      explanation: true,
      protagonist: true,
      swapNote: true,
      source: true,
      outfit: { select: OUTFIT_GARMENTS },
    },
  });
  const stale = rows.filter((r) => r.outfit.items.some((i) => !active.has(i.garment.id)));
  if (stale.length > 0)
    await db.matchCard.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
  const cards = rows.filter((r) => !stale.includes(r));

  let deck = await db.matchDeck.findUnique({
    where: { userId_filterKey: { userId, filterKey: key } },
  });
  if (cards.length <= MATCH_REFILL_AT && !deck?.exhausted && deck?.status !== "ERROR") {
    await requestBatch(db, userId, filters);
    deck = await db.matchDeck.findUnique({
      where: { userId_filterKey: { userId, filterKey: key } },
    });
  }
  const generating = deck?.status === "PENDING" || deck?.status === "PROCESSING";
  const status: DeckStatus =
    cards.length > 0
      ? generating
        ? "refilling"
        : "ready"
      : generating
        ? "loading"
        : deck?.status === "ERROR"
          ? "error"
          : deck?.exhausted
            ? "exhausted"
            : "loading";

  const garmentsOf = await signOutfits(
    storage,
    cards.map((c) => c.outfit),
  );
  // Fase 6: pregenera la pinta puesta de las próximas tarjetas (no se espera).
  const tryDeps = defaultTryOnDeps(db, storage);
  const ids = cards.map((c) => c.outfitId);
  void prefetchTryOns(tryDeps, userId, ids).catch((err) => console.error("[tryon]", err));
  const tryOns = await tryOnViews(tryDeps, userId, ids.slice(0, 10));
  return {
    status,
    message: status === "error" ? (deck?.error ?? null) : null,
    bodyPhotoUrl,
    cards: cards.map(({ outfit, ...c }) => ({
      ...c,
      garments: garmentsOf(outfit),
      tryOn: tryOns.get(c.outfitId) ?? null,
    })),
  };
}

/** POST /v1/matches/refresh { filtros } → vuelve a buscar (tras "agotada" o "error"). */
export async function refreshDeck(db: PrismaClient, userId: string, raw: unknown) {
  const filters = parseFilters(raw);
  await db.matchDeck.updateMany({
    where: { userId, filterKey: filterKey(filters) },
    data: { exhausted: false, status: "READY", error: null },
  });
  await requestBatch(db, userId, filters);
  return { queued: true };
}

/**
 * POST /v1/matches/swipe { cardId, action, dwellMs } → guarda el voto (SwipeEvent).
 * Me gusta = la pinta queda guardada (favorita). Repetir el mismo voto no duplica nada
 * (la web reenvía los votos hechos sin conexión).
 */
export async function swipe(db: PrismaClient, userId: string, raw: unknown) {
  const body = SwipeSchema.safeParse(raw);
  if (!body.success) throw badRequest("Voto inválido");
  const { cardId, action, dwellMs } = body.data;
  const card = await db.matchCard.findFirst({
    where: { id: cardId, userId },
    select: {
      id: true,
      outfitId: true,
      filterKey: true,
      action: true,
      outfit: { select: { isFavorite: true } },
    },
  });
  if (!card) throw notFound("Tarjeta no encontrada");
  if (card.action) return { ok: true, repeated: true };

  const madeFavorite = action === "LIKE" && !card.outfit.isFavorite;
  const filters = filtersFromKey(card.filterKey);
  await db.$transaction(async (tx) => {
    const ev = await tx.swipeEvent.create({
      data: {
        userId,
        outfitId: card.outfitId,
        action,
        filters: filters as Prisma.InputJsonValue,
        dwellMs: dwellMs ?? null,
      },
      select: { id: true },
    });
    await tx.matchCard.update({
      where: { id: card.id },
      data: { action, swipedAt: new Date(), madeFavorite, swipeEventId: ev.id },
    });
    if (madeFavorite)
      await tx.outfit.update({ where: { id: card.outfitId }, data: { isFavorite: true } });
  });

  // Lo demás (resumen de gustos, reponer la pila) va después de responder: el voto no espera.
  void afterSwipe(db, userId, card.filterKey, filters).catch(console.error);
  return { ok: true, repeated: false };
}

/** Tras un voto: cada TASTES_EVERY reescribe los gustos (sin IA) y repone la pila si quedan pocas. */
export async function afterSwipe(
  db: PrismaClient,
  userId: string,
  key: string,
  filters: MatchFilters,
) {
  const total = await db.swipeEvent.count({
    where: { userId, action: { in: ["LIKE", "DISLIKE"] } },
  });
  if (total % TASTES_EVERY === 0) await refreshSwipeTastes(db, userId);
  const left = await db.matchCard.count({ where: { userId, filterKey: key, swipedAt: null } });
  if (left <= MATCH_REFILL_AT) {
    const deck = await db.matchDeck.findUnique({
      where: { userId_filterKey: { userId, filterKey: key } },
      select: { exhausted: true, status: true },
    });
    if (!deck?.exhausted && deck?.status !== "ERROR") await requestBatch(db, userId, filters);
  }
}

/** POST /v1/matches/undo { cardId } → la tarjeta vuelve a la pila y el voto se borra. */
export async function undoSwipe(db: PrismaClient, userId: string, raw: unknown) {
  const body = z.object({ cardId: z.uuid() }).strict().safeParse(raw);
  if (!body.success) throw badRequest("Tarjeta inválida");
  const card = await db.matchCard.findFirst({
    where: { id: body.data.cardId, userId },
    select: {
      id: true,
      outfitId: true,
      swipedAt: true,
      madeFavorite: true,
      swipeEventId: true,
    },
  });
  if (!card) throw notFound("Tarjeta no encontrada");
  if (!card.swipedAt) return { ok: true };
  if (Date.now() - card.swipedAt.getTime() > UNDO_WINDOW_MS)
    throw badRequest("Ya pasó mucho tiempo para deshacer ese voto");
  await db.$transaction(async (tx) => {
    if (card.swipeEventId)
      await tx.swipeEvent.deleteMany({ where: { id: card.swipeEventId, userId } });
    await tx.matchCard.update({
      where: { id: card.id },
      data: { action: null, swipedAt: null, madeFavorite: false, swipeEventId: null },
    });
    if (card.madeFavorite)
      await tx.outfit.update({ where: { id: card.outfitId }, data: { isFavorite: false } });
  });
  return { ok: true };
}

/** GET /v1/matches/liked → pintas que le gustaron en el probador y siguen guardadas. */
export async function listLiked(db: PrismaClient, storage: StorageClient, userId: string) {
  const cards = await db.matchCard.findMany({
    where: { userId, action: "LIKE", outfit: { isFavorite: true } },
    orderBy: { swipedAt: "desc" },
    take: 100,
    select: {
      id: true,
      outfitId: true,
      name: true,
      explanation: true,
      swipedAt: true,
      outfit: { select: OUTFIT_GARMENTS },
    },
  });
  // Una pinta pudo gustar en dos pilas (filtros distintos): se muestra una vez.
  const unique = cards.filter((c, i) => cards.findIndex((x) => x.outfitId === c.outfitId) === i);
  const garmentsOf = await signOutfits(
    storage,
    unique.map((c) => c.outfit),
  );
  return {
    outfits: unique.map(({ outfit, ...c }) => ({ ...c, garments: garmentsOf(outfit) })),
  };
}

/** POST /v1/matches/liked/:outfitId/remove → deja de estar guardada (el voto se conserva). */
export async function unsaveLiked(db: PrismaClient, userId: string, outfitId: string) {
  if (!z.uuid().safeParse(outfitId).success) throw notFound();
  const r = await db.outfit.updateMany({
    where: { id: outfitId, userId },
    data: { isFavorite: false },
  });
  if (r.count === 0) throw notFound();
  return { ok: true };
}

/**
 * GET /v1/matches/stats → criterio de la Fase 3: la tasa de "me gusta" de los votos recientes
 * frente a los primeros 20.
 */
export async function matchStats(db: PrismaClient, userId: string) {
  const events = await db.swipeEvent.findMany({
    where: { userId, action: { in: ["LIKE", "DISLIKE"] } },
    orderBy: { createdAt: "asc" },
    select: { action: true },
  });
  const rate = (xs: typeof events) =>
    xs.length > 0 ? xs.filter((e) => e.action === "LIKE").length / xs.length : null;
  const profile = await db.styleProfile.findUnique({
    where: { userId },
    select: { learnedTastes: true },
  });
  const swipes = (profile?.learnedTastes as { swipes?: unknown } | null)?.swipes ?? null;
  return {
    total: events.length,
    likes: events.filter((e) => e.action === "LIKE").length,
    firstRate: rate(events.slice(0, 20)),
    recentRate: events.length >= 40 ? rate(events.slice(-20)) : null,
    tastes: swipes as { gusta: string[]; noGusta: string[]; actualizado: string } | null,
  };
}

import type { PrismaClient } from "@prisma/client";
import type { StorageClient } from "../../lib/storage.ts";
import { withThumbs } from "./urls.ts";
import { loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { colombiaToday } from "../outfits/outfits.ts";
import { ORPHAN_BELOW, costPerUse, idleDays, partnerCounts } from "./logic.ts";

const DAY = 86_400_000;

/**
 * GET /v1/stats → estadísticas del clóset (Fase 4): más usadas, nunca usadas, prendas llave
 * (en más pintas que le gustaron o usó), huérfanas (combinan con < 3), costo por uso.
 */
export async function closetStats(db: PrismaClient, storage: StorageClient, userId: string) {
  const now = new Date();
  const rows = await db.garment.findMany({
    where: { userId, status: { in: ["ACTIVE", "TO_FIX"] }, code: { not: null } },
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      subcategory: true,
      primaryColor: true,
      photoPath: true,
      cutoutPath: true,
      wearCount: true,
      lastWornAt: true,
      statusChangedAt: true,
      createdAt: true,
      priceCop: true,
    },
  });
  const signed = await withThumbs(storage, rows);
  const card = (g: (typeof signed)[number]) => ({
    id: g.id,
    code: g.code,
    name: g.name,
    category: g.category,
    subcategory: g.subcategory,
    primaryColor: g.primaryColor,
    thumbUrl: g.thumbUrl,
    cutoutUrl: g.cutoutUrl,
    wearCount: g.wearCount,
    idleDays: idleDays(g, now),
    costPerUse: costPerUse(g.priceCop, g.wearCount),
    priceCop: g.priceCop,
  });

  // Prendas llave: en cuántas pintas que le gustaron (♥, favoritas) o que usó aparece cada una.
  const loved = await db.outfitItem.groupBy({
    by: ["garmentId"],
    where: {
      garmentId: { in: rows.map((r) => r.id) },
      outfit: { OR: [{ isFavorite: true }, { wearLogs: { some: {} } }] },
    },
    _count: true,
  });
  const lovedBy = new Map(loved.map((l) => [l.garmentId, l._count]));

  const match = await loadMatchGarments(db, userId);
  const { rules } = await loadStyleConstraints(db, userId);
  const partners = partnerCounts(match, rules);

  const since30 = new Date(colombiaToday().getTime() - 30 * DAY);
  const worn30 = rows.filter((r) => r.lastWornAt && r.lastWornAt >= since30).length;
  const wears30 = await db.wearLog.count({ where: { userId, wornOn: { gte: since30 } } });

  const cards = signed.map(card);
  const byId = new Map(cards.map((c) => [c.id, c]));
  return {
    total: rows.length,
    usedLast30: worn30,
    checkInsLast30: wears30,
    mostUsed: [...cards]
      .filter((c) => c.wearCount > 0)
      .sort((a, b) => b.wearCount - a.wearCount)
      .slice(0, 6),
    neverUsed: cards.filter((c) => c.wearCount === 0).sort((a, b) => b.idleDays - a.idleDays),
    keys: [...lovedBy]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .flatMap(([id, n]) => (byId.get(id) ? [{ ...byId.get(id)!, outfits: n }] : [])),
    orphans: [...partners]
      .filter(([, n]) => n < ORPHAN_BELOW)
      .flatMap(([id, n]) => (byId.get(id) ? [{ ...byId.get(id)!, partners: n }] : []))
      .sort((a, b) => a.partners - b.partners),
    costPerUse: cards
      .filter((c) => c.costPerUse != null)
      .sort((a, b) => b.costPerUse! - a.costPerUse!)
      .slice(0, 8),
  };
}

/** GET /v1/rotation/outgoing → "Salir de la ropa": para vender o regalar, con su anuncio. */
export async function outgoing(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = await db.garment.findMany({
    where: { userId, status: { in: ["TO_SELL", "TO_GIVE"] } },
    orderBy: { statusChangedAt: "desc" },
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
      priceCop: true,
      size: true,
      marketplaceText: true,
      analysisStatus: true,
    },
  });
  return { garments: await withThumbs(storage, rows) };
}

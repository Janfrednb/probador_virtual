import type { Prisma, PrismaClient } from "@prisma/client";
import type { LearnedTastes } from "../favorites/favorites.ts";
import { computeAffinity, summarizeAffinity, type SwipeSample } from "./affinity.ts";

/** Cada cuántos swipes se reescribe el resumen de gustos (doc 07 §7.6). */
export const TASTES_EVERY = 20;

/** Swipes del último año con las prendas de cada pinta. */
export async function loadSwipeSamples(db: PrismaClient, userId: string): Promise<SwipeSample[]> {
  const events = await db.swipeEvent.findMany({
    where: {
      userId,
      action: { in: ["LIKE", "DISLIKE"] },
      createdAt: { gte: new Date(Date.now() - 365 * 86_400_000) },
    },
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: {
      action: true,
      createdAt: true,
      outfit: {
        select: {
          items: {
            select: { garment: { select: { id: true, code: true, primaryColor: true } } },
          },
        },
      },
    },
  });
  return events.map((e) => ({
    like: e.action === "LIKE",
    at: e.createdAt,
    garments: e.outfit.items.map((i) => ({
      id: i.garment.id,
      code: i.garment.code ?? "",
      color: i.garment.primaryColor,
    })),
  }));
}

/**
 * Reescribe StyleProfile.learnedTastes.swipes con lo aprendido de los votos. Conserva lo de
 * las pintas favoritas (2.14). Solo código: no gasta IA.
 */
export async function refreshSwipeTastes(db: PrismaClient, userId: string): Promise<void> {
  const samples = await loadSwipeSamples(db, userId);
  const codes = await db.garment.findMany({
    where: { userId, code: { not: null } },
    select: { id: true, code: true },
  });
  const swipes = summarizeAffinity(
    computeAffinity(samples),
    new Map(codes.map((g) => [g.id, g.code!])),
  );
  const profile = await db.styleProfile.findUnique({
    where: { userId },
    select: { learnedTastes: true },
  });
  const prev = (profile?.learnedTastes ?? null) as Partial<LearnedTastes> | null;
  const json = { ...prev, swipes } as unknown as Prisma.InputJsonValue;
  await db.styleProfile.upsert({
    where: { userId },
    update: { learnedTastes: json },
    create: {
      userId,
      learnedTastes: json,
      targetStyle: "",
      priorities: [],
      rules: [],
      colorimetry: {},
      proportions: {},
    },
  });
}

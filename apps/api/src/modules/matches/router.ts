import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import {
  getDeck,
  listLiked,
  matchStats,
  refreshDeck,
  swipe,
  undoSwipe,
  unsaveLiked,
} from "./service.ts";

/** Probador (Fase 3): pila de pintas para votar. */
export function createMatchesRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/matches?occasion=&climate=&rain=&forgotten= → { status, cards, bodyPhotoUrl } */
  router.get("/", async (req, res) => {
    res.json(await getDeck(prisma, storage, currentUser(req).id, req.query));
  });

  /** POST /v1/matches/refresh { occasion?, climate?, rain?, forgotten? } → { queued } */
  router.post("/refresh", async (req, res) => {
    res.status(202).json(await refreshDeck(prisma, currentUser(req).id, req.body));
  });

  /** POST /v1/matches/swipe { cardId, action: LIKE|DISLIKE, dwellMs? } */
  router.post("/swipe", async (req, res) => {
    res.json(await swipe(prisma, currentUser(req).id, req.body));
  });

  /** POST /v1/matches/undo { cardId } */
  router.post("/undo", async (req, res) => {
    res.json(await undoSwipe(prisma, currentUser(req).id, req.body));
  });

  /** GET /v1/matches/liked → { outfits } */
  router.get("/liked", async (req, res) => {
    res.json(await listLiked(prisma, storage, currentUser(req).id));
  });

  /** POST /v1/matches/liked/:outfitId/remove */
  router.post("/liked/:outfitId/remove", async (req, res) => {
    res.json(await unsaveLiked(prisma, currentUser(req).id, req.params.outfitId));
  });

  /** GET /v1/matches/stats → { total, likes, firstRate, recentRate, tastes } */
  router.get("/stats", async (req, res) => {
    res.json(await matchStats(prisma, currentUser(req).id));
  });

  return router;
}

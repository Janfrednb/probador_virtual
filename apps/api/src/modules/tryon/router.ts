import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { defaultTryOnDeps, getSettings, getTryOn, postTryOn, updateSettings } from "./tryon.ts";

/** Fase 6 · Probador con tu foto (virtual try-on). */
export function createTryOnRouter(storage: StorageClient) {
  const router = Router();
  const deps = defaultTryOnDeps(prisma, storage);

  /** GET /v1/tryon/settings */
  router.get("/settings", async (req, res) => {
    res.json(await getSettings(deps, currentUser(req).id));
  });

  /** PATCH /v1/tryon/settings { enabled?, dailyLimit? } */
  router.patch("/settings", async (req, res) => {
    res.json(await updateSettings(deps, currentUser(req).id, req.body));
  });

  /** GET /v1/tryon/:outfitId → { status, url } */
  router.get("/:outfitId", async (req, res) => {
    res.json(await getTryOn(deps, currentUser(req).id, req.params.outfitId));
  });

  /** POST /v1/tryon/:outfitId { retry? } → pide la imagen */
  router.post("/:outfitId", async (req, res) => {
    res.status(202).json(await postTryOn(deps, currentUser(req).id, req.params.outfitId, req.body));
  });

  return router;
}

import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { aiDeps } from "../ai/client.ts";
import { analyzeHair, deleteHair, getHair, listHair } from "./hair.ts";

/** Fase 7 · Pelo y barba. */
export function createHairRouter(storage: StorageClient) {
  const router = Router();

  /** POST /v1/hair { frontPath, profilePath?, goal? } → análisis (tarda ~30 s) */
  router.post("/", async (req, res) => {
    res
      .status(201)
      .json(await analyzeHair({ db: prisma, storage, ai: aiDeps }, currentUser(req).id, req.body));
  });

  /** GET /v1/hair → { checks } historial */
  router.get("/", async (req, res) => {
    res.json({ checks: await listHair(prisma, storage, currentUser(req).id) });
  });

  /** GET /v1/hair/:id */
  router.get("/:id", async (req, res) => {
    res.json(await getHair(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** DELETE /v1/hair/:id → 204 (borra también las fotos) */
  router.delete("/:id", async (req, res) => {
    await deleteHair(prisma, storage, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

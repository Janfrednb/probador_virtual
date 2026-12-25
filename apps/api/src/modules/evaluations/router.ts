import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { aiDeps } from "../ai/client.ts";
import {
  evaluateOutfit,
  getEvaluation,
  listEvaluations,
  saveAsOutfit,
  woreToday,
} from "./service.ts";

/** Evaluar una pinta con foto (2.10) y guardarla o registrar el uso (2.11). */
export function createEvaluationsRouter(storage: StorageClient) {
  const router = Router();

  /** POST /v1/evaluations { photoPath, occasion?, weather?, codes? } → evaluación (tarda ~20 s) */
  router.post("/", async (req, res) => {
    const userId = currentUser(req).id;
    res
      .status(201)
      .json(await evaluateOutfit({ db: prisma, storage, ai: aiDeps }, userId, req.body));
  });

  /** GET /v1/evaluations → { evaluations } recientes */
  router.get("/", async (req, res) => {
    res.json({ evaluations: await listEvaluations(prisma, storage, currentUser(req).id) });
  });

  /** GET /v1/evaluations/:id */
  router.get("/:id", async (req, res) => {
    res.json(await getEvaluation(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** POST /v1/evaluations/:id/save-outfit → { outfitId, signature, created } */
  router.post("/:id/save-outfit", async (req, res) => {
    const out = await saveAsOutfit(prisma, currentUser(req).id, req.params.id);
    res.json({ outfitId: out.outfitId, signature: out.signature, created: out.created });
  });

  /** POST /v1/evaluations/:id/wore-today → { outfitId, signature, counted } */
  router.post("/:id/wore-today", async (req, res) => {
    res.json(await woreToday(prisma, currentUser(req).id, req.params.id));
  });

  return router;
}

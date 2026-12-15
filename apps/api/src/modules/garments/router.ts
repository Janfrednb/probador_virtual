import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { createGarments, listGarments } from "./service.ts";

export function createGarmentsRouter(storage: StorageClient): Router {
  const router = Router();

  /** GET /v1/garments → { garments } (sin vendidas ni regaladas) */
  router.get("/", async (req, res) => {
    res.json({ garments: await listGarments(prisma, storage, currentUser(req).id) });
  });

  /**
   * POST /v1/garments { items: [{ photoPath, category, code? }] } (1 a 20)
   * → { results: [{ ok, created, garment } | { ok: false, error }] }, en el mismo orden.
   */
  router.post("/", async (req, res) => {
    const results = await createGarments(prisma, storage, currentUser(req).id, req.body);
    res.status(results.some((r) => r.ok && r.created) ? 201 : 200).json({ results });
  });

  return router;
}

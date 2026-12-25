import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { addFavorites, deleteFavorite, editTastes, listFavorites } from "./favorites.ts";

/** Mis pintas favoritas (2.14). */
export function createFavoritesRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/favorites → { looks, tastes, summarizing } */
  router.get("/", async (req, res) => {
    res.json(await listFavorites(prisma, storage, currentUser(req).id));
  });

  /** POST /v1/favorites { photoPaths } → { added } (análisis en la cola) */
  router.post("/", async (req, res) => {
    res.status(202).json(await addFavorites(prisma, currentUser(req).id, req.body));
  });

  /** PATCH /v1/favorites/tastes { resumen } → gustos con el resumen editado */
  router.patch("/tastes", async (req, res) => {
    res.json({ tastes: await editTastes(prisma, currentUser(req).id, req.body) });
  });

  /** DELETE /v1/favorites/:id */
  router.delete("/:id", async (req, res) => {
    await deleteFavorite(prisma, storage, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

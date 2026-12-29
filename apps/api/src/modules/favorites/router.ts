import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { badRequest } from "../../lib/errors.ts";
import { aiDeps } from "../ai/client.ts";
import { addFavorites, deleteFavorite, editTastes, listFavorites } from "./favorites.ts";
import { addFromUrl, recreateLook, saveRecreation } from "./inspiration.ts";

/** Inspiración: pintas favoritas (2.14), desde fotos o enlaces, y "algo parecido". */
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

  /** POST /v1/favorites/from-url { url } → baja la imagen del enlace (Pinterest...) */
  router.post("/from-url", async (req, res) => {
    res
      .status(202)
      .json(await addFromUrl({ db: prisma, storage, ai: aiDeps }, currentUser(req).id, req.body));
  });

  /** POST /v1/favorites/:id/recreate → algo parecido con mi clóset */
  router.post("/:id/recreate", async (req, res) => {
    res.json(
      await recreateLook({ db: prisma, storage, ai: aiDeps }, currentUser(req).id, req.params.id),
    );
  });

  /** POST /v1/favorites/:id/recreate/:index/save → guarda esa pinta */
  router.post("/:id/recreate/:index/save", async (req, res) => {
    const n = Number(req.params.index);
    if (!Number.isInteger(n) || n < 0 || n > 5) throw badRequest("Índice inválido");
    res.json(await saveRecreation(prisma, currentUser(req).id, req.params.id, n));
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

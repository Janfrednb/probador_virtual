import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { deleteBodyPhoto, listBodyPhotos, saveBodyPhoto } from "./service.ts";

export function createBodyPhotosRouter(storage: StorageClient): Router {
  const router = Router();

  /** GET /v1/body-photos → { photos: [{ id, type, isPrimary, takenAt, url }] } (url válida 10 min) */
  router.get("/", async (req, res) => {
    res.json({ photos: await listBodyPhotos(prisma, storage, currentUser(req).id) });
  });

  /** POST /v1/body-photos { type, storagePath } → la foto guardada; reemplaza la anterior de ese tipo */
  router.post("/", async (req, res) => {
    res.status(201).json(await saveBodyPhoto(prisma, storage, currentUser(req).id, req.body));
  });

  /** DELETE /v1/body-photos/:id → 204; borra la fila y el archivo */
  router.delete("/:id", async (req, res) => {
    await deleteBodyPhoto(prisma, storage, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

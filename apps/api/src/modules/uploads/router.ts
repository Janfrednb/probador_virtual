import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { createUploadTargets } from "./service.ts";

/**
 * POST /v1/uploads  { bucket, contentType, count? }  →  { uploads: UploadTarget[] }
 * El cliente sube directo a Storage con cada URL y luego confirma con la ruta
 * (p. ej. POST /v1/garments), donde se vuelve a comprobar que la ruta es suya.
 */
export function createUploadsRouter(storage: StorageClient): Router {
  const router = Router();
  router.post("/", async (req, res) => {
    const uploads = await createUploadTargets(storage, currentUser(req).id, req.body);
    res.status(201).json({ uploads });
  });
  return router;
}

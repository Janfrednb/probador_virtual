import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import {
  confirmGarments,
  createGarments,
  enqueuePendingTags,
  getGarment,
  listGarments,
  listToReview,
  setGarmentStatus,
  updateGarment,
} from "./service.ts";
import { removeCutout, setCutout } from "./cutout.ts";
import { deleteGarments } from "./delete.ts";
import { addPhoto, removePhoto, setMainPhoto } from "./photos.ts";

export function createGarmentsRouter(storage: StorageClient): Router {
  const router = Router();

  /** GET /v1/garments[?archived=1] → { garments } (por defecto sin vendidas ni regaladas) */
  router.get("/", async (req, res) => {
    const archived = req.query.archived === "1";
    res.json({ garments: await listGarments(prisma, storage, currentUser(req).id, { archived }) });
  });

  /** POST /v1/garments/tag-pending → { queued } encola el etiquetado de las que no lo tienen (2.4) */
  router.post("/tag-pending", async (req, res) => {
    res.json({ queued: await enqueuePendingTags(prisma, currentUser(req).id) });
  });

  /** GET /v1/garments/review → { garments } por confirmar categoría, con la sugerencia de la IA (2.5) */
  router.get("/review", async (req, res) => {
    res.json({ garments: await listToReview(prisma, storage, currentUser(req).id) });
  });

  /** POST /v1/garments/confirm { items: [{ id, category }] } → { results: [{ id, ok, code }] } (2.5) */
  router.post("/confirm", async (req, res) => {
    res.json({ results: await confirmGarments(prisma, currentUser(req).id, req.body) });
  });

  /** GET /v1/garments/:id → detalle con todos los campos */
  router.get("/:id", async (req, res) => {
    res.json(await getGarment(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** PATCH /v1/garments/:id { brand?, size?, priceCop?, purchasedAt?, notes?, subcategory?, primaryColor?, fit? } */
  router.patch("/:id", async (req, res) => {
    res.json(await updateGarment(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  /**
   * POST /v1/garments/delete { ids } → { deleted, codes, outfitsRemoved }
   * Borra para siempre (duplicadas, errores). Vender o regalar usa /status.
   */
  router.post("/delete", async (req, res) => {
    res.json(await deleteGarments(prisma, storage, currentUser(req).id, req.body));
  });

  /** POST /v1/garments/:id/photos { photoPath } → detalle (agrega espalda/detalle, máx. 4) */
  router.post("/:id/photos", async (req, res) => {
    res.json(await addPhoto(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  /** POST /v1/garments/:id/photos/remove { photoPath } → detalle */
  router.post("/:id/photos/remove", async (req, res) => {
    res.json(await removePhoto(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  /** POST /v1/garments/:id/photos/main { photoPath } → detalle (esa pasa a ser la principal) */
  router.post("/:id/photos/main", async (req, res) => {
    res.json(await setMainPhoto(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  /** POST /v1/garments/:id/cutout { cutoutPath } | { failed: true } → detalle (2.6) */
  router.post("/:id/cutout", async (req, res) => {
    res.json(await setCutout(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  /** DELETE /v1/garments/:id/cutout → detalle, de vuelta con la foto original */
  router.delete("/:id/cutout", async (req, res) => {
    res.json(await removeCutout(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** POST /v1/garments/:id/status { status } → detalle actualizado (1.13) */
  router.post("/:id/status", async (req, res) => {
    res.json(await setGarmentStatus(prisma, storage, currentUser(req).id, req.params.id, req.body));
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

import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { actOnAlert, listAlerts } from "./alerts.ts";
import { requestAnalysis } from "./analyze.ts";
import { closetStats, outgoing } from "./stats.ts";
import { checkIn, deleteWear, todayView } from "./wear.ts";

/** Registro de uso (Fase 4). Se monta en /v1/wear. */
export function createWearRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/wear/today → registros recientes y sugerencias de un toque */
  router.get("/today", async (req, res) => {
    res.json(await todayView(prisma, storage, currentUser(req).id));
  });

  /** POST /v1/wear { outfitId | garmentIds, occasion?, photoPath?, daysAgo? } */
  router.post("/", async (req, res) => {
    res.status(201).json(await checkIn(prisma, currentUser(req).id, req.body));
  });

  /** DELETE /v1/wear/:id → deshacer */
  router.delete("/:id", async (req, res) => {
    await deleteWear(prisma, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

/** Alertas, análisis, "Salir de la ropa" y estadísticas (Fase 4). Se monta en /v1/rotation. */
export function createRotationRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/rotation → { alerts } (revisa las prendas si hace rato no se revisan) */
  router.get("/", async (req, res) => {
    res.json(await listAlerts(prisma, storage, currentUser(req).id));
  });

  /** GET /v1/rotation/outgoing → { garments } para vender o regalar */
  router.get("/outgoing", async (req, res) => {
    res.json(await outgoing(prisma, storage, currentUser(req).id));
  });

  /** POST /v1/rotation/:id { action: snooze|probar|arreglar|vender|regalar } */
  router.post("/:id", async (req, res) => {
    res.json(await actOnAlert(prisma, currentUser(req).id, req.params.id, req.body));
  });

  /** POST /v1/rotation/analyze/:garmentId { sell? } → { queued } */
  router.post("/analyze/:id", async (req, res) => {
    res
      .status(202)
      .json(await requestAnalysis(prisma, currentUser(req).id, req.params.id, req.body));
  });

  /** GET /v1/rotation/stats/closet → estadísticas del clóset */
  router.get("/stats/closet", async (req, res) => {
    res.json(await closetStats(prisma, storage, currentUser(req).id));
  });

  return router;
}

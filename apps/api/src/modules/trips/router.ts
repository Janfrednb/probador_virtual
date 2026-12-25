import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import {
  createTrip,
  deleteTrip,
  getTrip,
  listTrips,
  replan,
  setPacked,
  swapDay,
} from "./service.ts";

/** Planificador de viaje (2.15). */
export function createTripsRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/trips → { trips } */
  router.get("/", async (req, res) => {
    res.json({ trips: await listTrips(prisma, currentUser(req).id) });
  });

  /** POST /v1/trips { destination, startDate, climate, rain, days[], notes } → viaje (plan en cola) */
  router.post("/", async (req, res) => {
    res.status(201).json(await createTrip(prisma, currentUser(req).id, req.body));
  });

  /** GET /v1/trips/:id → días con pinta y maleta */
  router.get("/:id", async (req, res) => {
    res.json(await getTrip(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** POST /v1/trips/:id/packed { garmentId, packed } */
  router.post("/:id/packed", async (req, res) => {
    res.json(await setPacked(prisma, currentUser(req).id, req.params.id, req.body));
  });

  /** POST /v1/trips/:id/days/:day/swap → { jobId } */
  router.post("/:id/days/:day/swap", async (req, res) => {
    res.status(202).json(await swapDay(prisma, currentUser(req).id, req.params.id, req.params.day));
  });

  /** POST /v1/trips/:id/replan → { queued } */
  router.post("/:id/replan", async (req, res) => {
    res.status(202).json(await replan(prisma, currentUser(req).id, req.params.id));
  });

  /** DELETE /v1/trips/:id */
  router.delete("/:id", async (req, res) => {
    await deleteTrip(prisma, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

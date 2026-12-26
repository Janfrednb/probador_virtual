import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { createWeek, deleteWeek, getWeek, swapWeekDay } from "./service.ts";

/** Plan semanal (Fase 3). */
export function createWeeksRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/weeks?start=YYYY-MM-DD → { week | null } */
  router.get("/", async (req, res) => {
    res.json(await getWeek(prisma, storage, currentUser(req).id, req.query.start));
  });

  /** POST /v1/weeks { weekStart, days[7] } → semana (plan en cola) */
  router.post("/", async (req, res) => {
    res.status(201).json(await createWeek(prisma, currentUser(req).id, req.body));
  });

  /** POST /v1/weeks/:id/days/:day/swap → { jobId } */
  router.post("/:id/days/:day/swap", async (req, res) => {
    res
      .status(202)
      .json(await swapWeekDay(prisma, currentUser(req).id, req.params.id, req.params.day));
  });

  /** DELETE /v1/weeks/:id */
  router.delete("/:id", async (req, res) => {
    await deleteWeek(prisma, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}

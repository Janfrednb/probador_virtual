import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { aiDeps } from "../ai/client.ts";
import {
  addCheckToList,
  checkPurchase,
  deleteItem,
  getCheck,
  listChecks,
  listShopping,
  refreshIdeas,
  updateItem,
} from "./shopping.ts";

/** Fase 5 · Compras: lista por impacto dentro del presupuesto y "¿Lo compro?". */
export function createShoppingRouter(storage: StorageClient) {
  const router = Router();
  const deps = { db: prisma, storage, ai: aiDeps };

  /** GET /v1/shopping → lista por mes, aparte y compradas */
  router.get("/", async (req, res) => {
    res.json(await listShopping(prisma, currentUser(req).id));
  });

  /** POST /v1/shopping/ideas → la IA propone de nuevo (≈ 20 s) */
  router.post("/ideas", async (req, res) => {
    res.json(await refreshIdeas(deps, currentUser(req).id));
  });

  /** PATCH /v1/shopping/items/:id { status, pricePaidCop? } */
  router.patch("/items/:id", async (req, res) => {
    res.json(await updateItem(prisma, currentUser(req).id, req.params.id, req.body));
  });

  /** DELETE /v1/shopping/items/:id */
  router.delete("/items/:id", async (req, res) => {
    await deleteItem(prisma, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  /** POST /v1/shopping/checks { photoPaths, priceCop?, store?, note? } → "¿Lo compro?" */
  router.post("/checks", async (req, res) => {
    res.status(201).json(await checkPurchase(deps, currentUser(req).id, req.body));
  });

  /** GET /v1/shopping/checks → { checks } */
  router.get("/checks", async (req, res) => {
    res.json({ checks: await listChecks(prisma, storage, currentUser(req).id) });
  });

  /** GET /v1/shopping/checks/:id */
  router.get("/checks/:id", async (req, res) => {
    res.json(await getCheck(prisma, storage, currentUser(req).id, req.params.id));
  });

  /** POST /v1/shopping/checks/:id/add { bought } */
  router.post("/checks/:id/add", async (req, res) => {
    res.json(await addCheckToList(prisma, storage, currentUser(req).id, req.params.id, req.body));
  });

  return router;
}

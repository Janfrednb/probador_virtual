import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { deleteProfile, getProfile, saveProfile } from "./service.ts";
import { acceptBlocks, getDraft, requestGeneration } from "./generate.ts";

/** Perfil de estilo: edición manual (1.9), generación con IA (2.8) y aceptar por bloques (2.9). */
export const profileRouter = Router();

/** GET /v1/profile → { profile } (null si aún no hay) */
profileRouter.get("/", async (req, res) => {
  res.json({ profile: await getProfile(prisma, currentUser(req).id) });
});

/** PUT /v1/profile → crea o reemplaza el perfil completo */
profileRouter.put("/", async (req, res) => {
  res.json({ profile: await saveProfile(prisma, currentUser(req).id, req.body, "replace") });
});

/** PATCH /v1/profile → cambia solo los campos enviados (404 si no hay perfil) */
profileRouter.patch("/", async (req, res) => {
  res.json({ profile: await saveProfile(prisma, currentUser(req).id, req.body, "patch") });
});

/** POST /v1/profile/generate → { draft } (2.8: la IA lo arma en la cola, unos 40 s) */
profileRouter.post("/generate", async (req, res) => {
  res.status(202).json({ draft: await requestGeneration(prisma, currentUser(req).id) });
});

/** GET /v1/profile/draft → { draft } con la última propuesta de la IA (null si nunca) */
profileRouter.get("/draft", async (req, res) => {
  res.json({ draft: await getDraft(prisma, currentUser(req).id) });
});

/** POST /v1/profile/accept { blocks } → { profile } (2.9: aceptar por bloques) */
profileRouter.post("/accept", async (req, res) => {
  const userId = currentUser(req).id;
  await acceptBlocks(prisma, userId, req.body);
  res.json({ profile: await getProfile(prisma, userId) });
});

/** DELETE /v1/profile → 204 */
profileRouter.delete("/", async (req, res) => {
  await deleteProfile(prisma, currentUser(req).id);
  res.status(204).end();
});

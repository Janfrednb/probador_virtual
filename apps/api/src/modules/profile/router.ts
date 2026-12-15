import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { deleteProfile, getProfile, saveProfile } from "./service.ts";

/** Perfil de estilo (1.9): edición manual. La generación con IA llega en la Fase 2 (2.8). */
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

/** DELETE /v1/profile → 204 */
profileRouter.delete("/", async (req, res) => {
  await deleteProfile(prisma, currentUser(req).id);
  res.status(204).end();
});

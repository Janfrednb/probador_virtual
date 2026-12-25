import { Router } from "express";
import { z } from "zod";
import { notFound } from "../../lib/errors.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";

export const jobsRouter = Router();

/** GET /v1/jobs/:id → estado de un trabajo propio (para mostrar "etiquetando…"). */
jobsRouter.get("/:id", async (req, res) => {
  const user = currentUser(req);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound();
  const job = await prisma.job.findFirst({
    where: { id: id.data, userId: user.id },
    select: { id: true, type: true, status: true, attempts: true, updatedAt: true },
  });
  if (!job) throw notFound();
  res.json({ job });
});

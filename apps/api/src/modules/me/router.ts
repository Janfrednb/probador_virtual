import { Router } from "express";
import { z } from "zod";
import { OCCASIONS } from "@pv/shared";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";

export const meRouter = Router();

const UpdateMeSchema = z
  .object({
    displayName: z.string().trim().max(60),
    heightCm: z.number().int().min(120).max(230),
    sizes: z.object({
      top: z.string().max(10).optional(),
      bottom: z.string().max(10).optional(),
      shoes: z.string().max(10).optional(),
    }),
    monthlyBudgetCop: z.number().int().min(0).max(10_000_000),
    city: z.string().trim().max(80),
    weeklyOccasions: z.partialRecord(z.enum(OCCASIONS), z.number().int().min(0).max(7)),
    stylesLiked: z.array(z.string().trim().max(80)).max(20),
    stylesDisliked: z.array(z.string().trim().max(80)).max(20),
    references: z.array(z.string().trim().max(300)).max(20),
    preferredStores: z.array(z.string().trim().max(60)).max(20),
  })
  .partial();

meRouter.get("/", (req, res) => {
  res.json(currentUser(req));
});

meRouter.patch("/", async (req, res) => {
  const user = currentUser(req);
  const data = UpdateMeSchema.parse(req.body);
  const updated = await prisma.user.update({ where: { id: user.id }, data });
  res.json(updated);
});

import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { MeUpdateSchema } from "@pv/shared";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";

export const meRouter = Router();

/** Lo que ve el cliente: sin authId ni campos internos. */
const ME_SELECT = {
  id: true,
  displayName: true,
  heightCm: true,
  sizes: true,
  monthlyBudgetCop: true,
  city: true,
  country: true,
  climate: true,
  timezone: true,
  weeklyOccasions: true,
  stylesLiked: true,
  stylesDisliked: true,
  references: true,
  preferredStores: true,
  declaredRules: true,
  onboardedAt: true,
  dailyTryOnLimit: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

meRouter.get("/", async (req, res) => {
  const { id } = currentUser(req);
  res.json(await prisma.user.findUniqueOrThrow({ where: { id }, select: ME_SELECT }));
});

/** Guarda cualquier subconjunto de los datos del onboarding; cada paso guarda lo suyo. */
meRouter.patch("/", async (req, res) => {
  const user = currentUser(req);
  const { completeOnboarding, ...data } = MeUpdateSchema.parse(req.body);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      ...data,
      // Las tallas se fusionan: guardar solo `top` no borra `bottom`.
      ...(data.sizes ? { sizes: { ...(user.sizes as object | null), ...data.sizes } } : {}),
      ...(completeOnboarding && !user.onboardedAt ? { onboardedAt: new Date() } : {}),
    },
    select: ME_SELECT,
  });
  res.json(updated);
});

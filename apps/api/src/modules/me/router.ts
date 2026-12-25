import { Router, type RequestHandler } from "express";
import type { Prisma, User } from "@prisma/client";
import { z } from "zod";
import { CONSENT_VERSION, ConsentSchema, DELETE_CONFIRM_WORD, MeUpdateSchema } from "@pv/shared";
import type { AuthAdmin } from "../../lib/authAdmin.ts";
import { HttpError } from "../../lib/errors.ts";
import { prisma } from "../../lib/prisma.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { deleteAllUserData } from "./deleteAll.ts";
import { aiUsageReport } from "../ai/usage.ts";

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
  consents: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/** Guardado en User.consents. */
interface Consents {
  service?: { v: number; at: string };
  research?: { value: boolean; at: string };
}

/** Consentimiento vigente del servicio (versión actual). */
export const hasServiceConsent = (u: Pick<User, "consents">) =>
  ((u.consents as Consents | null)?.service?.v ?? 0) >= CONSENT_VERSION;

/** Para rutas que reciben datos del usuario (fotos): sin consentimiento, 403. */
export const requireConsent: RequestHandler = (req, _res, next) => {
  next(
    hasServiceConsent(currentUser(req))
      ? undefined
      : new HttpError(403, "consent_required", "Primero acepta cómo se usan tus datos"),
  );
};

/** Vista del cliente: el consentimiento resumido, sin el JSON interno. */
function view(u: Prisma.UserGetPayload<{ select: typeof ME_SELECT }>) {
  const { consents, ...rest } = u;
  const c = consents as Consents | null;
  return {
    ...rest,
    consent: {
      service: hasServiceConsent(u),
      serviceAt: c?.service?.at ?? null,
      research: c?.research?.value ?? false,
      version: CONSENT_VERSION,
    },
  };
}

export function createMeRouter(deps: { storage: StorageClient; authAdmin: AuthAdmin }) {
  const router = Router();

  router.get("/", async (req, res) => {
    const { id } = currentUser(req);
    res.json(view(await prisma.user.findUniqueOrThrow({ where: { id }, select: ME_SELECT })));
  });

  /** GET /v1/me/ai-usage → usos de hoy (con el tope) y costo estimado del mes (2.13). */
  router.get("/ai-usage", async (req, res) => {
    res.json(await aiUsageReport(prisma, currentUser(req).id));
  });

  /** Guarda cualquier subconjunto de los datos del onboarding; cada paso guarda lo suyo. */
  router.patch("/", async (req, res) => {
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
    res.json(view(updated));
  });

  /**
   * POST /v1/me/consent { service: true, research?: boolean }
   * Registra versión y fecha. Volver a enviarlo actualiza la opción de investigación.
   */
  router.post("/consent", async (req, res) => {
    const user = currentUser(req);
    const { research } = ConsentSchema.parse(req.body);
    const prev = (user.consents as Consents | null) ?? {};
    const now = new Date().toISOString();
    const consents: Consents = {
      service: hasServiceConsent(user) ? prev.service : { v: CONSENT_VERSION, at: now },
      research: prev.research?.value === research ? prev.research : { value: research, at: now },
    };
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { consents: consents as Prisma.InputJsonValue },
      select: ME_SELECT,
    });
    res.json(view(updated));
  });

  /**
   * DELETE /v1/me/data { confirm: "BORRAR" } → 200 { deleted: true, objects }
   * Borra archivos, filas y la cuenta. La sesión deja de servir.
   */
  router.delete("/data", async (req, res) => {
    z.object({
      confirm: z.literal(DELETE_CONFIRM_WORD, `Escribe ${DELETE_CONFIRM_WORD} para confirmar`),
    }).parse(req.body ?? {});
    const { objects } = await deleteAllUserData(
      prisma,
      deps.storage,
      deps.authAdmin,
      currentUser(req),
    );
    res.json({ deleted: true, objects });
  });

  return router;
}

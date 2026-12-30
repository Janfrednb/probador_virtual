import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import type { Env } from "./config/env.ts";
import { createAuthMiddleware } from "./middleware/auth.ts";
import { createLoadUser } from "./middleware/loadUser.ts";
import { errorHandler } from "./middleware/errorHandler.ts";
import { createMeRouter, requireConsent } from "./modules/me/router.ts";
import { createUploadsRouter } from "./modules/uploads/router.ts";
import { createGarmentsRouter } from "./modules/garments/router.ts";
import { createBodyPhotosRouter } from "./modules/body-photos/router.ts";
import { profileRouter } from "./modules/profile/router.ts";
import { createSupabaseStorage, type StorageClient } from "./lib/storage.ts";
import { createAuthAdmin, type AuthAdmin } from "./lib/authAdmin.ts";
import { jobsRouter } from "./modules/jobs/router.ts";
import { createTripsRouter } from "./modules/trips/router.ts";
import { createEvaluationsRouter } from "./modules/evaluations/router.ts";
import { createHairRouter } from "./modules/hair/router.ts";
import { createAccessRouter } from "./modules/access/access.ts";
import { createFavoritesRouter } from "./modules/favorites/router.ts";
import { createMatchesRouter } from "./modules/matches/router.ts";
import { createWeeksRouter } from "./modules/week/router.ts";
import { createRotationRouter, createWearRouter } from "./modules/rotation/router.ts";
import { createCategoriesRouter } from "./modules/categories/router.ts";
import { createChatRouter } from "./modules/chat/router.ts";
import { createShoppingRouter } from "./modules/shopping/router.ts";
import { createTryOnRouter } from "./modules/tryon/router.ts";

export function createApp(env: Env, deps: { storage?: StorageClient; authAdmin?: AuthAdmin } = {}) {
  const supabase = { supabaseUrl: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY };
  const storage = deps.storage ?? createSupabaseStorage(supabase);
  const authAdmin = deps.authAdmin ?? createAuthAdmin(supabase);
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(compression()); // el listado con URLs firmadas pesa ~4 veces menos
  app.use(cors({ origin: env.WEB_ORIGIN.split(","), credentials: false }));
  app.use(express.json({ limit: "1mb" })); // las fotos van directo a Storage, nunca por aquí

  app.get("/health", (_req, res) => {
    // ai: solo si hay llave configurada (sí/no); nunca se expone la llave.
    res.json({ ok: true, ai: Boolean(process.env.ANTHROPIC_API_KEY) });
  });

  // Sin sesión: crear la cuenta o cambiar la contraseña con el código de acceso.
  app.use("/auth", createAccessRouter({ authAdmin, accessCode: () => process.env.ACCESS_CODE }));

  const v1 = express.Router();
  v1.use(
    createAuthMiddleware({ supabaseUrl: env.SUPABASE_URL, jwtSecret: env.SUPABASE_JWT_SECRET }),
  );
  v1.use(createLoadUser(authAdmin));
  v1.use("/me", createMeRouter({ storage, authAdmin }));
  // Toda foto entra por aquí: sin consentimiento no se recibe ningún dato nuevo (1.14).
  v1.use("/uploads", requireConsent, createUploadsRouter(storage));
  v1.use("/garments", createGarmentsRouter(storage));
  v1.use("/body-photos", createBodyPhotosRouter(storage));
  v1.use("/profile", profileRouter);
  v1.use("/jobs", jobsRouter);
  v1.use("/trips", requireConsent, createTripsRouter(storage));
  v1.use("/evaluations", requireConsent, createEvaluationsRouter(storage));
  v1.use("/hair", requireConsent, createHairRouter(storage));
  v1.use("/favorites", requireConsent, createFavoritesRouter(storage));
  v1.use("/matches", requireConsent, createMatchesRouter(storage));
  v1.use("/weeks", requireConsent, createWeeksRouter(storage));
  v1.use("/wear", requireConsent, createWearRouter(storage));
  v1.use("/rotation", requireConsent, createRotationRouter(storage));
  v1.use("/categories", requireConsent, createCategoriesRouter());
  v1.use("/chat", requireConsent, createChatRouter(storage));
  v1.use("/shopping", requireConsent, createShoppingRouter(storage));
  v1.use("/tryon", requireConsent, createTryOnRouter(storage));
  app.use("/v1", v1);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Ruta no encontrada" } });
  });
  app.use(errorHandler);
  return app;
}

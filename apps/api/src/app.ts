import express from "express";
import cors from "cors";
import helmet from "helmet";
import type { Env } from "./config/env.ts";
import { createAuthMiddleware } from "./middleware/auth.ts";
import { loadUser } from "./middleware/loadUser.ts";
import { errorHandler } from "./middleware/errorHandler.ts";
import { meRouter } from "./modules/me/router.ts";

export function createApp(env: Env) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN.split(","), credentials: false }));
  app.use(express.json({ limit: "1mb" })); // las fotos van directo a Storage, nunca por aquí

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  const v1 = express.Router();
  v1.use(createAuthMiddleware({ supabaseUrl: env.SUPABASE_URL, jwtSecret: env.SUPABASE_JWT_SECRET }));
  v1.use(loadUser);
  v1.use("/me", meRouter);
  app.use("/v1", v1);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Ruta no encontrada" } });
  });
  app.use(errorHandler);
  return app;
}

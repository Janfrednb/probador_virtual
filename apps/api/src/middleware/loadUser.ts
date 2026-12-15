import type { RequestHandler } from "express";
import type { User } from "@prisma/client";
import type { AuthAdmin } from "../lib/authAdmin.ts";
import { prisma } from "../lib/prisma.ts";
import { unauthorized } from "../lib/errors.ts";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

/**
 * Deja el User en req.user (por authId de Supabase). Lo normal es que exista: una sola consulta.
 * Si no existe se crea, pero antes se confirma que la cuenta sigue viva en Supabase Auth:
 * tras "borrar todo" (1.14) el JWT aún es válido hasta que vence y no debe resucitar al usuario.
 */
export function createLoadUser(authAdmin: AuthAdmin): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    try {
      const authId = req.auth.authId;
      let user = await prisma.user.findUnique({ where: { authId } });
      if (!user) {
        if (!(await authAdmin.userExists(authId)))
          return next(unauthorized("Esta cuenta ya no existe"));
        // upsert: cubre dos primeras peticiones simultáneas.
        user = await prisma.user.upsert({ where: { authId }, create: { authId }, update: {} });
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Para handlers que corren después de loadUser. */
export function currentUser(req: Parameters<RequestHandler>[0]): User {
  if (!req.user) throw unauthorized();
  return req.user;
}

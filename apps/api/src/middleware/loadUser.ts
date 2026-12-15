import type { RequestHandler } from "express";
import type { User } from "@prisma/client";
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

/** Crea el User en el primer acceso (por authId de Supabase) y lo deja en req.user. */
export const loadUser: RequestHandler = async (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  try {
    // Lo normal es que ya exista: una sola consulta. El upsert solo en el primer acceso
    // (y cubre dos primeras peticiones simultáneas).
    req.user =
      (await prisma.user.findUnique({ where: { authId: req.auth.authId } })) ??
      (await prisma.user.upsert({
        where: { authId: req.auth.authId },
        create: { authId: req.auth.authId },
        update: {},
      }));
    next();
  } catch (err) {
    next(err);
  }
};

/** Para handlers que corren después de loadUser. */
export function currentUser(req: Parameters<RequestHandler>[0]): User {
  if (!req.user) throw unauthorized();
  return req.user;
}

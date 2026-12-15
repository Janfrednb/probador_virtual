import type { RequestHandler } from "express";
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from "jose";
import { unauthorized } from "../lib/errors.ts";

export interface AuthUser {
  authId: string;
  email?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthUser;
    }
  }
}

/**
 * Verifica el JWT de Supabase Auth.
 * - Proyectos con llaves de firma asimétricas: se valida contra el JWKS público del proyecto.
 * - Proyectos con el secreto heredado (HS256): se valida con SUPABASE_JWT_SECRET.
 */
export function createAuthMiddleware(opts: {
  supabaseUrl: string;
  jwtSecret?: string;
}): RequestHandler {
  const issuer = `${opts.supabaseUrl.replace(/\/$/, "")}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  const secret = opts.jwtSecret ? new TextEncoder().encode(opts.jwtSecret) : undefined;

  async function verify(token: string): Promise<JWTPayload> {
    const verifyOpts = { issuer, audience: "authenticated" };
    if (decodeProtectedHeader(token).alg === "HS256") {
      if (!secret) throw new Error("HS256 sin SUPABASE_JWT_SECRET");
      return (await jwtVerify(token, secret, verifyOpts)).payload;
    }
    return (await jwtVerify(token, jwks, verifyOpts)).payload;
  }

  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return next(unauthorized());
    try {
      const payload = await verify(header.slice(7));
      if (!payload.sub) return next(unauthorized());
      req.auth = {
        authId: payload.sub,
        email: typeof payload.email === "string" ? payload.email : undefined,
      };
      next();
    } catch {
      next(unauthorized("Sesión inválida o expirada"));
    }
  };
}

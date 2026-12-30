import { timingSafeEqual, createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { HttpError, badRequest } from "../../lib/errors.ts";
import type { AuthAdmin } from "../../lib/authAdmin.ts";

/**
 * Entrar sin enlaces por correo: la cuenta se crea (o se le cambia la contraseña) con un
 * código de acceso que solo conoce la casa (`ACCESS_CODE` en el servidor). Así nadie de
 * afuera puede abrir cuentas ni gastar la IA, y no hace falta enviar correos.
 */
export const AccessSchema = z
  .object({
    email: z.email().max(200),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(72),
    code: z.string().max(200),
  })
  .strict();

const hash = (s: string) => createHash("sha256").update(s).digest();
/** Comparación en tiempo constante (no revela cuántos caracteres acertaste). */
export function codeMatches(given: string, expected: string): boolean {
  return timingSafeEqual(hash(given.trim()), hash(expected.trim()));
}

/** Tope de intentos fallidos (para todos): 10 cada 15 min. Adivinar el código no es viable. */
export function createFailureLimiter(max = 10, windowMs = 15 * 60_000, now = () => Date.now()) {
  let fails: number[] = [];
  return {
    blocked() {
      const t = now();
      fails = fails.filter((f) => t - f < windowMs);
      return fails.length >= max;
    },
    fail() {
      fails.push(now());
    },
  };
}

export function createAccessRouter(deps: {
  authAdmin: AuthAdmin;
  accessCode: () => string | undefined;
}) {
  const router = Router();
  const limiter = createFailureLimiter();

  /** POST /auth/access { email, password, code } → 200 { result: created|updated } */
  router.post("/access", async (req, res) => {
    const expected = deps.accessCode();
    if (!expected || expected.trim().length < 6)
      throw new HttpError(503, "access_off", "El ingreso con contraseña aún no está configurado.");
    if (limiter.blocked())
      throw new HttpError(429, "too_many", "Demasiados intentos. Espera 15 minutos.");
    const parsed = AccessSchema.safeParse(req.body);
    if (!parsed.success)
      throw badRequest(parsed.error.issues[0]?.message ?? "Revisa el correo y la contraseña");
    const { email, password, code } = parsed.data;
    if (!codeMatches(code, expected)) {
      limiter.fail();
      throw new HttpError(403, "bad_code", "El código de acceso no es correcto.");
    }
    const result = await deps.authAdmin.setPassword(email.trim(), password);
    console.log(JSON.stringify({ event: "access_password", result }));
    res.json({ result });
  });

  return router;
}

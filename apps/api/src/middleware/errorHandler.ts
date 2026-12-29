import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { HttpError } from "../lib/errors.ts";

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof ZodError) {
    res
      .status(400)
      .json({ error: { code: "validation", message: "Datos inválidos", issues: err.issues } });
    return;
  }
  // La cuenta de la IA sin saldo o en su tope mensual (Anthropic responde 400/429 con este texto).
  const msg = err instanceof Error ? err.message : "";
  if (/usage limits|credit balance/i.test(msg)) {
    console.error("[ai] cuenta sin saldo o en su tope:", msg.slice(0, 200));
    res.status(503).json({
      error: {
        code: "ai_unavailable",
        message: "La IA no está disponible en este momento (tope de la cuenta). Intenta más tarde.",
      },
    });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "internal", message: "Algo falló de nuestro lado" } });
};

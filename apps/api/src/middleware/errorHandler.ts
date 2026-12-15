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
  console.error(err);
  res.status(500).json({ error: { code: "internal", message: "Algo falló de nuestro lado" } });
};

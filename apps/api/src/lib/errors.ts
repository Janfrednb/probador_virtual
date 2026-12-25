export class HttpError extends Error {
  // Sin "parameter properties": los tests corren con node --experimental-strip-types.
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const unauthorized = (msg = "Necesitas iniciar sesión") =>
  new HttpError(401, "unauthorized", msg);
export const notFound = (msg = "No encontrado") => new HttpError(404, "not_found", msg);
export const badRequest = (msg: string) => new HttpError(400, "bad_request", msg);

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const unauthorized = (msg = "Necesitas iniciar sesión") =>
  new HttpError(401, "unauthorized", msg);
export const notFound = (msg = "No encontrado") => new HttpError(404, "not_found", msg);
export const badRequest = (msg: string) => new HttpError(400, "bad_request", msg);

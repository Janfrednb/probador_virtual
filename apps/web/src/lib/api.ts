import { env } from "./env.ts";
import { supabase } from "./supabase.ts";
import { reportApiReachable } from "./reachability.ts";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** fetch tipado hacia la API con el JWT de Supabase. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    // fetch solo lanza por red (sin conexión, DNS, CORS): el aviso de "sin conexión" se enciende.
    reportApiReachable(false);
    throw new ApiError(0, "network", "Sin conexión. Revisa tu red e intenta de nuevo.");
  }
  reportApiReachable(true);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code: string; message: string };
    } | null;
    throw new ApiError(
      res.status,
      body?.error?.code ?? "http",
      body?.error?.message ?? res.statusText,
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

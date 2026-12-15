/**
 * Cliente mínimo de las APIs de administración de Supabase (Storage y Auth) para scripts.
 * Usa la service role / secret key: nunca se importa desde el código de la app web.
 */

export interface AdminConfig {
  url: string;
  serviceKey: string;
}

export function adminConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AdminConfig {
  const url = env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en apps/api/.env");
  }
  return { url, serviceKey };
}

export async function adminFetch(
  cfg: AdminConfig,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("apikey", cfg.serviceKey);
  headers.set("Authorization", `Bearer ${cfg.serviceKey}`);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  return fetch(`${cfg.url}${path}`, { ...init, headers });
}

export async function expectOk(res: Response, what: string): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

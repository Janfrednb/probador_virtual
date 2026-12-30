/** Administración de Supabase Auth con la service key (solo servidor). */
export interface AuthAdmin {
  /** Elimina la cuenta. Si ya no existe, no es error (permite reintentar un borrado a medias). */
  deleteUser(authId: string): Promise<void>;
  /** ¿Sigue existiendo la cuenta? (un JWT sigue siendo válido un rato después de borrarla) */
  userExists(authId: string): Promise<boolean>;
  /**
   * Crea la cuenta con contraseña (ya confirmada, sin correo) o, si el correo ya existe,
   * le pone esta contraseña. Solo se llama después de validar el código de acceso.
   */
  setPassword(email: string, password: string): Promise<"created" | "updated">;
}

export function createAuthAdmin(opts: { supabaseUrl: string; serviceKey: string }): AuthAdmin {
  const base = `${opts.supabaseUrl.replace(/\/$/, "")}/auth/v1`;
  const headers = { apikey: opts.serviceKey, Authorization: `Bearer ${opts.serviceKey}` };
  return {
    async userExists(authId) {
      const res = await fetch(`${base}/admin/users/${encodeURIComponent(authId)}`, { headers });
      if (res.ok) return true;
      if (res.status === 404) return false;
      throw new Error(`Auth get user: HTTP ${res.status} ${await res.text()}`);
    },
    async setPassword(email, password) {
      const json = { ...headers, "Content-Type": "application/json" };
      const list = await fetch(`${base}/admin/users?page=1&per_page=1000`, { headers });
      if (!list.ok) throw new Error(`Auth list users: HTTP ${list.status}`);
      const { users } = (await list.json()) as { users: { id: string; email?: string }[] };
      const found = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
      const res = found
        ? await fetch(`${base}/admin/users/${encodeURIComponent(found.id)}`, {
            method: "PUT",
            headers: json,
            body: JSON.stringify({ password, email_confirm: true }),
          })
        : await fetch(`${base}/admin/users`, {
            method: "POST",
            headers: json,
            body: JSON.stringify({ email, password, email_confirm: true }),
          });
      if (!res.ok) throw new Error(`Auth set password: HTTP ${res.status} ${await res.text()}`);
      return found ? "updated" : "created";
    },
    async deleteUser(authId) {
      const res = await fetch(`${base}/admin/users/${encodeURIComponent(authId)}`, {
        method: "DELETE",
        headers,
      });
      if (!res.ok && res.status !== 404)
        throw new Error(`Auth delete: HTTP ${res.status} ${await res.text()}`);
    },
  };
}

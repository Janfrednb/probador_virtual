/** Administración de Supabase Auth con la service key (solo servidor). */
export interface AuthAdmin {
  /** Elimina la cuenta. Si ya no existe, no es error (permite reintentar un borrado a medias). */
  deleteUser(authId: string): Promise<void>;
  /** ¿Sigue existiendo la cuenta? (un JWT sigue siendo válido un rato después de borrarla) */
  userExists(authId: string): Promise<boolean>;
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

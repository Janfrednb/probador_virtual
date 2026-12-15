import { useEffect, useState } from "react";
import { isAuthRetryableFetchError, type Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase.ts";
import { env } from "../lib/env.ts";
import { clearUserData } from "../lib/offline.ts";

/** Clave con la que supabase-js guarda la sesión (valor por defecto: sb-<ref>-auth-token). */
const STORAGE_KEY = `sb-${new URL(env.supabaseUrl).hostname.split(".")[0]}-auth-token`;

/**
 * Sesión guardada, aunque su token de acceso haya vencido. Solo se usa sin red: supabase-js no puede
 * renovarla y respondería "sin sesión", y la app mostraría el login en vez del clóset guardado.
 * La API no se llama sin red, y al volver la conexión supabase-js la renueva sola.
 */
function storedSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Session | null;
    return s?.access_token && s.refresh_token && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

/** undefined = cargando; null = sin sesión. */
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(() =>
    typeof navigator !== "undefined" && !navigator.onLine ? storedSession() : undefined,
  );
  useEffect(() => {
    let alive = true;
    // Red que dice estar conectada pero no responde: supabase-js reintenta renovar el token ~30 s.
    // Pasados 3 s se usa la sesión guardada; si luego llega la respuesta real, la reemplaza.
    const fallback = setTimeout(() => {
      if (alive) setSession((prev) => (prev === undefined ? storedSession() : prev));
    }, 3000);
    if (navigator.onLine) {
      void supabase.auth.getSession().then(({ data, error }) => {
        clearTimeout(fallback);
        if (!alive) return;
        setSession(
          data.session ?? (error && isAuthRetryableFetchError(error) ? storedSession() : null),
        );
      });
    }
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      // El arranque lo resuelve getSession (incluido el caso sin red).
      if (event === "INITIAL_SESSION") return;
      if (event === "SIGNED_OUT") void clearUserData();
      setSession(s);
    });
    return () => {
      alive = false;
      clearTimeout(fallback);
      data.subscription.unsubscribe();
    };
  }, []);
  return session;
}

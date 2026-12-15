import { useEffect, useSyncExternalStore } from "react";
import { env } from "./env.ts";

/**
 * ¿Hay conexión de verdad? navigator.onLine solo sabe si hay interfaz de red: con wifi sin internet
 * dice true. Por eso también cuenta si la última llamada a la API falló por red (api.ts lo avisa).
 */
let apiReachable = true;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function reportApiReachable(ok: boolean) {
  if (ok === apiReachable) return;
  apiReachable = ok;
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export const useOnline = () =>
  useSyncExternalStore(subscribe, () => navigator.onLine && apiReachable);

/**
 * Al abrir la app y al volver la red: una consulta ligera a /health (5 s máx.).
 * Enciende el aviso aunque nada pida datos (lo guardado aún está fresco) y, en un servidor
 * gratuito que se duerme, lo va despertando mientras se ve el clóset.
 */
export function useHealthProbe() {
  useEffect(() => {
    const probe = () => {
      fetch(`${env.apiUrl}/health`, { signal: AbortSignal.timeout(5000), cache: "no-store" })
        .then((r) => reportApiReachable(r.ok))
        .catch(() => reportApiReachable(false));
    };
    probe();
    window.addEventListener("online", probe);
    return () => window.removeEventListener("online", probe);
  }, []);
}

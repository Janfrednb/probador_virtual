import { useHealthProbe, useOnline } from "../lib/reachability.ts";

/** Aviso fijo arriba mientras no hay red: lo que se ve es lo guardado en el equipo. */
export function OfflineBanner() {
  useHealthProbe();
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-50 bg-carbon px-4 py-2 text-center text-xs text-hueso"
    >
      Sin conexión: ves tu clóset guardado. Los cambios no se guardan hasta que vuelva la red.
    </div>
  );
}

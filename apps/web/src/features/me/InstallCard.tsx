import { useInstall } from "../../lib/install.ts";

/** Instalar la app (1.15). Android/Chrome: botón; iPhone: instrucciones (Safari no tiene botón). */
export function InstallCard() {
  const { state, install } = useInstall();
  if (state === "installed" || state === "unavailable") return null;
  return (
    <div className="mt-2 rounded-2xl bg-arena px-4 py-3">
      <span className="block text-sm font-medium">Instalar en tu celular</span>
      {state === "prompt" ? (
        <>
          <span className="block text-xs opacity-60">
            Se abre como app y funciona sin conexión.
          </span>
          <button
            onClick={() => void install()}
            className="mt-2 rounded-full bg-carbon px-4 py-2 text-sm text-hueso"
          >
            Instalar
          </button>
        </>
      ) : (
        <span className="block text-xs opacity-60">
          En Safari toca Compartir (el cuadro con la flecha) y luego “Agregar a inicio”.
        </span>
      )}
    </div>
  );
}

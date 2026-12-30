import { Link } from "react-router";
import { useTryOnSettings, useUpdateTryOnSettings } from "./tryon.ts";

const usd = (n: number) => `US$${n.toFixed(2)}`;

/**
 * Fase 6 · Probador con tu foto: activar (con explicación de a dónde va la foto), tope diario
 * y uso del mes. Apagado por defecto.
 */
export function TryOnSettingsCard() {
  const q = useTryOnSettings();
  const update = useUpdateTryOnSettings();
  const s = q.data;
  // Dormida (Fase 6 sin proveedor configurado): no se muestra para no confundir.
  if (!s?.available) return null;
  return (
    <section className="mt-3 rounded-2xl bg-arena p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">Probador con tu foto</h2>
          <p className="mt-0.5 text-xs opacity-70">
            En el probador ves la pinta puesta sobre tu foto de cuerpo, generada con IA.
          </p>
        </div>
        {s.available && (
          <label className="flex shrink-0 cursor-pointer items-center gap-2">
            <span className="sr-only">Activar el probador con tu foto</span>
            <input
              type="checkbox"
              role="switch"
              checked={s.enabled}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ enabled: e.target.checked })}
              className="peer sr-only"
            />
            <span
              aria-hidden
              className={`relative h-6 w-11 rounded-full transition ${s.enabled ? "bg-oliva" : "bg-carbon/25"}`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-hueso shadow transition-all ${s.enabled ? "left-5.5" : "left-0.5"}`}
              />
            </span>
          </label>
        )}
      </div>

      {!s.available ? (
        <p className="mt-2 text-xs opacity-70">Todavía no está configurado en la app.</p>
      ) : (
        <>
          <p className="mt-3 text-xs opacity-80">
            Al activarlo, tu foto de cuerpo y las fotos de tus prendas se envían a FASHN (a través
            de fal.ai) solo para generar la imagen. Las imágenes quedan privadas en tu cuenta; si
            borras la foto de cuerpo, se borran con ella.
          </p>
          {s.enabled && !s.hasBodyPhoto && (
            <p className="mt-2 text-xs font-medium text-terracota">
              Falta tu foto de cuerpo de frente.{" "}
              <Link to="/me/photos" className="underline">
                Tómatela
              </Link>
            </p>
          )}
          {s.enabled && (
            <>
              <label className="mt-3 flex items-center justify-between gap-2">
                <span>Máximo por día</span>
                <select
                  value={s.dailyLimit}
                  disabled={update.isPending}
                  onChange={(e) => update.mutate({ dailyLimit: Number(e.target.value) })}
                  className="rounded-xl bg-hueso px-2 py-1"
                >
                  {[3, 5, 10, 15, 20].map((n) => (
                    <option key={n} value={n}>
                      {n} pintas
                    </option>
                  ))}
                </select>
              </label>
              <p className="mt-2 text-xs opacity-70">
                Hoy: {s.usedToday} de {s.dailyLimit} · Este mes: {usd(s.monthUsd)} de{" "}
                {usd(s.monthCapUsd)}
                {s.costPerOutfitUsd != null && ` · ≈ ${usd(s.costPerOutfitUsd)} por pinta`}
              </p>
            </>
          )}
          {update.isError && <p className="mt-2 text-xs text-terracota">{update.error.message}</p>}
        </>
      )}
    </section>
  );
}

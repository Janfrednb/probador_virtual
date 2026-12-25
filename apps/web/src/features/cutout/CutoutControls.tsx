import { useState } from "react";
import type { GarmentDetail } from "../closet/garments.ts";
import { canRemoveBg, useCutoutGarment, useRemoveCutout } from "./removeBg.ts";

/** Botones de la prenda para quitar el fondo (en el celular) o volver a la foto original. */
export function CutoutControls({ g }: { g: GarmentDetail }) {
  const cut = useCutoutGarment(g.id);
  const undo = useRemoveCutout(g.id);
  const [download, setDownload] = useState<number | null>(null);
  if (!canRemoveBg && !g.cutoutUrl) return null;

  if (g.cutoutUrl)
    return (
      <button
        disabled={undo.isPending}
        onClick={() => undo.mutate()}
        className="mt-3 block w-full text-center text-sm underline opacity-60"
      >
        {undo.isPending ? "Quitando…" : "Quitar el recorte (usar la foto original)"}
      </button>
    );

  return (
    <div className="mt-3 text-center">
      <button
        disabled={cut.isPending}
        onClick={() => cut.mutate((p) => setDownload(p))}
        className="w-full rounded-full bg-arena py-3 text-sm font-medium disabled:opacity-60"
      >
        {cut.isPending
          ? download !== null && download < 1
            ? `Preparando (una sola vez)… ${Math.round(download * 100)} %`
            : "Quitando el fondo…"
          : "Quitar el fondo"}
      </button>
      {!cut.isPending && !cut.error && (
        <p className="mt-1 text-xs opacity-50">
          Se hace en tu celular, gratis. La primera vez descarga unos 45 MB.
        </p>
      )}
      {cut.error && (
        <p className="mt-1 text-xs text-terracota">
          No se pudo: {cut.error.message}. La prenda sigue con su foto.
        </p>
      )}
    </div>
  );
}

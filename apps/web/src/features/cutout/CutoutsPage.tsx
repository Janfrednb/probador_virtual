import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useGarments } from "../closet/garments.ts";
import { applyCutout, canRemoveBg, cutoutGarment } from "./removeBg.ts";

/** Quitar el fondo a varias prendas seguidas (2.6). Corre mientras la pantalla esté abierta. */
export function CutoutsPage() {
  const garments = useGarments();
  // La lista guardada puede ir un paso atrás (p. ej. un recorte recién hecho): se pide fresca.
  const { refetch } = garments;
  useEffect(() => void refetch(), [refetch]);
  const todo = (garments.data ?? []).filter(
    (g) => g.code && g.status === "ACTIVE" && g.cutoutStatus === "PENDING",
  );
  const [running, setRunning] = useState(false);
  const [download, setDownload] = useState<number | null>(null);
  const [done, setDone] = useState<
    { id: string; code: string; url: string | null; error?: string }[]
  >([]);
  const [current, setCurrent] = useState<string | null>(null);
  const stop = useRef(false);

  const queryClient = useQueryClient();
  async function run() {
    stop.current = false;
    setRunning(true);
    for (const g of todo) {
      if (stop.current) break;
      setCurrent(g.code);
      try {
        const r = await cutoutGarment(g.id, setDownload);
        applyCutout(queryClient, r);
        setDone((d) => [...d, { id: g.id, code: g.code!, url: r.cutoutUrl }]);
      } catch (err) {
        setDone((d) => [
          ...d,
          {
            id: g.id,
            code: g.code!,
            url: null,
            error: err instanceof Error ? err.message : "falló",
          },
        ]);
        // Sin modelo no hay nada que hacer con las demás.
        if (String(err).includes("modelo")) break;
      }
    }
    setCurrent(null);
    setRunning(false);
    void garments.refetch();
  }

  const left = todo.length;
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Quitar fondos</h1>
      <p className="mt-1 text-sm opacity-60">
        Deja cada prenda sola, sin el fondo de la foto, para verlas mejor en las pintas. Se hace en
        tu celular, gratis: la primera vez descarga unos 45 MB (mejor con wifi) y luego tarda unos
        segundos por prenda. Deja esta pantalla abierta mientras trabaja.
      </p>

      {!canRemoveBg ? (
        <p className="mt-6 text-sm text-terracota">
          Este navegador no puede hacerlo. Prueba con Chrome o con Safari actualizado.
        </p>
      ) : running ? (
        <div className="mt-6">
          <p className="text-sm">
            {download !== null && download < 1
              ? `Preparando (una sola vez)… ${Math.round(download * 100)} %`
              : `Recortando ${current ?? ""}… quedan ${left}`}
          </p>
          <button
            onClick={() => (stop.current = true)}
            className="mt-3 w-full rounded-full bg-arena py-3 text-sm font-medium"
          >
            Detener después de esta
          </button>
        </div>
      ) : left > 0 ? (
        <button
          onClick={() => void run()}
          className="mt-6 w-full rounded-full bg-carbon py-3.5 font-medium text-hueso"
        >
          Quitar el fondo a {left} prenda{left === 1 ? "" : "s"}
        </button>
      ) : (
        <p className="mt-6 text-sm opacity-70">
          {garments.isPending
            ? "Cargando…"
            : "Todas tus prendas ya tienen su recorte (o lo quitaste)."}
        </p>
      )}

      {done.length > 0 && (
        <ul className="mt-6 grid grid-cols-3 gap-2">
          {done.map((d) => (
            <li key={d.id}>
              <Link to={`/closet/g/${d.id}`} className="block rounded-xl bg-arena p-2 text-center">
                {d.url ? (
                  <img
                    crossOrigin="anonymous"
                    src={d.url}
                    alt={d.code}
                    className="aspect-square w-full object-contain"
                  />
                ) : (
                  <span className="flex aspect-square items-center justify-center text-[10px] text-terracota">
                    {d.error ?? "falló"}
                  </span>
                )}
                <span className="mt-1 block text-xs font-semibold">{d.code}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

import { Link } from "react-router";
import { useLiked, useUnsaveLiked } from "./matches.ts";

/** Pintas que le gustaron en el probador (quedan guardadas). */
export function LikedPage() {
  const liked = useLiked();
  const unsave = useUnsaveLiked();
  const outfits = liked.data?.outfits ?? [];

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/probador" className="text-sm opacity-60">
        ← Probador
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Me gustaron</h1>
      <p className="mt-1 text-sm opacity-60">
        Las pintas a las que les diste ♥ en el probador. Entran a tu plan semanal.
      </p>

      {liked.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : outfits.length === 0 ? (
        <p className="mt-6 text-sm opacity-60">
          Aún no hay ninguna.{" "}
          <Link to="/probador" className="underline">
            Ve al probador
          </Link>{" "}
          y desliza a la derecha las que te gusten.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {outfits.map((o) => (
            <li key={o.outfitId} className="rounded-2xl bg-arena p-3">
              <div className="flex gap-1.5 overflow-x-auto">
                {o.garments.map((g) => (
                  <Link
                    key={g.id}
                    to={`/closet/g/${g.id}`}
                    className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-hueso"
                  >
                    {(g.cutoutUrl ?? g.thumbUrl) && (
                      <img
                        crossOrigin="anonymous"
                        src={g.cutoutUrl ?? g.thumbUrl!}
                        alt=""
                        className={`h-full w-full ${g.cutoutUrl ? "object-contain p-1" : "object-cover"}`}
                      />
                    )}
                    <span className="absolute bottom-0.5 left-0.5 rounded-full bg-hueso/85 px-1.5 text-[10px] font-semibold">
                      {g.code}
                    </span>
                  </Link>
                ))}
              </div>
              <p className="mt-2 text-sm font-medium">
                {o.name ?? o.garments.map((g) => g.code).join(" + ")}
              </p>
              {o.explanation && <p className="text-xs opacity-70">{o.explanation}</p>}
              <button
                onClick={() => unsave.mutate(o.outfitId)}
                className="mt-2 text-xs text-terracota underline"
              >
                Quitar de las que me gustaron
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

import { Link } from "react-router";
import { useMatchStats } from "./matches.ts";

const pct = (r: number | null) => (r == null ? "—" : `${Math.round(r * 100)} %`);

/** Lo que la app aprendió de los votos del probador (va en Mi estilo). */
export function SwipeLearning() {
  const stats = useMatchStats();
  const s = stats.data;
  if (!s || s.total === 0)
    return (
      <Link
        to="/probador"
        className="mt-3 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
      >
        <span>
          <span className="block text-sm font-medium">Probador</span>
          <span className="block text-xs opacity-70">
            Vota pintas armadas con tu clóset y la app aprende lo que te gusta
          </span>
        </span>
        <span aria-hidden>→</span>
      </Link>
    );
  return (
    <section className="mt-3 rounded-2xl bg-arena px-4 py-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium">Lo que aprendí de tus votos</h2>
        <Link to="/probador" className="text-xs underline opacity-70">
          Probador
        </Link>
      </div>
      <p className="mt-1 text-xs opacity-70">
        {s.total} votos · {s.likes} me gustaron · primeros 20: {pct(s.firstRate)}
        {s.recentRate != null ? ` · últimos 20: ${pct(s.recentRate)}` : ""}
      </p>
      {s.tastes ? (
        <>
          {s.tastes.gusta.length > 0 && (
            <p className="mt-2 text-sm">
              <span className="opacity-60">Te gusta: </span>
              {s.tastes.gusta.join(", ")}
            </p>
          )}
          {s.tastes.noGusta.length > 0 && (
            <p className="mt-1 text-sm">
              <span className="opacity-60">No te gusta: </span>
              {s.tastes.noGusta.join(", ")}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs opacity-60">El resumen sale cada 20 votos.</p>
      )}
    </section>
  );
}

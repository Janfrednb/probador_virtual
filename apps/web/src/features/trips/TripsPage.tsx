import { Link } from "react-router";
import { dayLabel, useTrips } from "./trips.ts";

/** Mis viajes: el más reciente primero, y el botón para armar uno nuevo. */
export function TripsPage() {
  const trips = useTrips();
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mis viajes</h1>
      <p className="mt-1 text-sm opacity-60">
        Una pinta por día con tu ropa, y la maleta lista para empacar. No repite las pintas de tus
        últimos 2 viajes.
      </p>

      <Link
        to="/trips/new"
        className="mt-5 block rounded-full bg-carbon py-3 text-center text-sm font-medium text-hueso"
      >
        Planear un viaje
      </Link>

      {trips.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : (trips.data ?? []).length === 0 ? (
        <p className="mt-6 text-sm opacity-60">Todavía no hay viajes.</p>
      ) : (
        <ul className="mt-6 space-y-2">
          {trips.data!.map((t) => (
            <li key={t.id}>
              <Link
                to={`/trips/${t.id}`}
                className="flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
              >
                <span>
                  <span className="block font-medium">{t.destination}</span>
                  <span className="block text-xs opacity-60">
                    {dayLabel(t.startDate)} · {t.dayCount} {t.dayCount === 1 ? "día" : "días"}
                  </span>
                </span>
                <span className="text-xs opacity-60">
                  {t.planStatus === "READY"
                    ? "Listo"
                    : t.planStatus === "ERROR"
                      ? "Con error"
                      : "Armando…"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

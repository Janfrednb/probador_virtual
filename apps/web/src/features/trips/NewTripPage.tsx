import { useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  MAX_TRIP_DAYS,
  TRIP_CLIMATES,
  TRIP_CLIMATE_LABELS,
  TRIP_OCCASIONS,
  TRIP_OCCASION_LABELS,
  type TripClimate,
  type TripOccasion,
} from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import { dayLabel, useCreateTrip } from "./trips.ts";

/** Próximo lunes (o hoy si es lunes), en YYYY-MM-DD local. */
function nextMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const chip = (on: boolean) =>
  `rounded-full px-3.5 py-2 text-sm ${on ? "bg-carbon text-hueso" : "bg-arena"}`;

export function NewTripPage() {
  const navigate = useNavigate();
  const create = useCreateTrip();
  const [destination, setDestination] = useState("");
  const [startDate, setStartDate] = useState(nextMonday);
  const [days, setDays] = useState<TripOccasion[]>([
    "OFICINA",
    "OFICINA",
    "OFICINA",
    "OFICINA",
    "OFICINA",
  ]);
  const [climate, setClimate] = useState<TripClimate>("TEMPLADO");
  const [rain, setRain] = useState(false);
  const [notes, setNotes] = useState("");

  const resize = (n: number) =>
    setDays((d) =>
      n > d.length ? [...d, ...Array<TripOccasion>(n - d.length).fill("OFICINA")] : d.slice(0, n),
    );
  const dateOf = (i: number) => {
    const d = new Date(`${startDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString();
  };

  const ok = destination.trim().length >= 2 && !!startDate && days.length > 0;
  const error =
    create.error instanceof ApiError
      ? create.error.message
      : create.error
        ? "No se pudo crear el viaje"
        : null;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/trips" className="text-sm opacity-60">
        ← Mis viajes
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Nuevo viaje</h1>
      <p className="mt-1 text-sm opacity-60">
        Dinos a dónde y qué tienes cada día. La IA arma una pinta por día con tu ropa, sin repetir
        las de tus últimos viajes.
      </p>

      <label className="mt-6 block text-sm font-medium">
        Destino
        <input
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          placeholder="Bogotá"
          maxLength={60}
          className="mt-1.5 w-full rounded-xl bg-arena px-4 py-2.5 font-normal focus:ring-2 focus:ring-camel focus:outline-none"
        />
      </label>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium">
          Primer día
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="mt-1.5 w-full rounded-xl bg-arena px-3 py-2.5 font-normal"
          />
        </label>
        <label className="block text-sm font-medium">
          Días
          <select
            value={days.length}
            onChange={(e) => resize(Number(e.target.value))}
            className="mt-1.5 w-full rounded-xl bg-arena px-3 py-2.5 font-normal"
          >
            {Array.from({ length: MAX_TRIP_DAYS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "día" : "días"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="mt-5 text-sm font-medium">Clima</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {TRIP_CLIMATES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setClimate(c)}
            className={chip(climate === c)}
          >
            {TRIP_CLIMATE_LABELS[c]}
          </button>
        ))}
        <button type="button" onClick={() => setRain(!rain)} className={chip(rain)}>
          {rain ? "Con lluvia ✓" : "Con lluvia"}
        </button>
      </div>

      <p className="mt-5 text-sm font-medium">Qué tienes cada día</p>
      <ul className="mt-1.5 space-y-2">
        {days.map((occ, i) => (
          <li key={i} className="flex items-center gap-3 rounded-xl bg-arena px-3 py-2">
            <span className="w-24 shrink-0 text-sm">
              {startDate ? dayLabel(dateOf(i)) : `Día ${i + 1}`}
            </span>
            <select
              value={occ}
              onChange={(e) =>
                setDays((d) => d.map((x, k) => (k === i ? (e.target.value as TripOccasion) : x)))
              }
              className="min-w-0 flex-1 rounded-lg bg-hueso px-2 py-1.5 text-sm"
            >
              {TRIP_OCCASIONS.map((o) => (
                <option key={o} value={o}>
                  {TRIP_OCCASION_LABELS[o]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>

      <label className="mt-5 block text-sm font-medium">
        Algo más <span className="font-normal opacity-60">(opcional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={300}
          rows={2}
          placeholder="Ej.: el jueves hay cena con el equipo; solo llevo maleta de mano"
          className="mt-1.5 w-full rounded-xl bg-arena px-4 py-2.5 font-normal focus:ring-2 focus:ring-camel focus:outline-none"
        />
      </label>

      {error && <p className="mt-4 text-sm text-terracota">{error}</p>}

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        <button
          type="button"
          disabled={!ok || create.isPending}
          onClick={() =>
            create.mutate(
              {
                destination: destination.trim(),
                startDate,
                climate,
                rain,
                days,
                notes: notes.trim() || null,
              },
              { onSuccess: (t) => navigate(`/trips/${t.id}`, { replace: true }) },
            )
          }
          className="w-full rounded-full bg-carbon py-3.5 font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {create.isPending
            ? "Creando…"
            : `Armar ${days.length} ${days.length === 1 ? "pinta" : "pintas"}`}
        </button>
      </div>
    </main>
  );
}

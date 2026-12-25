import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError } from "../../lib/api.ts";
import { CATEGORY_LABELS, TRIP_CLIMATE_LABELS, TRIP_OCCASION_LABELS } from "@pv/shared";
import {
  dayLabel,
  useDeleteTrip,
  useReplan,
  useSetPacked,
  useSwapDay,
  useTrip,
  type TripDetail,
  type TripGarment,
} from "./trips.ts";

/** Plan del viaje: una pinta por día y la maleta con su checklist. */
export function TripPage() {
  const { id = "" } = useParams();
  const trip = useTrip(id);
  const [tab, setTab] = useState<"pintas" | "maleta">("pintas");
  const t = trip.data;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/trips" className="text-sm opacity-60">
        ← Mis viajes
      </Link>
      {!t ? (
        <p className="mt-6 text-sm opacity-60">
          {trip.isError ? "No se encontró el viaje." : "Cargando…"}
        </p>
      ) : (
        <>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t.destination}</h1>
          <p className="text-sm opacity-60">
            {dayLabel(t.startDate)} · {t.days.length} {t.days.length === 1 ? "día" : "días"} ·{" "}
            {TRIP_CLIMATE_LABELS[t.climate]}
            {t.rain ? ", con lluvia" : ""}
          </p>

          {t.planStatus === "PENDING" || t.planStatus === "PROCESSING" ? (
            <div className="mt-6 rounded-2xl bg-arena p-5 text-center">
              <p className="animate-pulse font-medium">Armando tus pintas…</p>
              <p className="mt-1 text-sm opacity-60">
                Tarda unos 30 segundos. Puedes salir y volver.
              </p>
            </div>
          ) : t.planStatus === "ERROR" ? (
            <ErrorBox t={t} />
          ) : (
            <>
              <div className="mt-5 grid grid-cols-2 rounded-full bg-arena p-1 text-sm">
                {(["pintas", "maleta"] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => setTab(k)}
                    className={`rounded-full py-2 ${tab === k ? "bg-hueso font-medium shadow-sm" : "opacity-60"}`}
                  >
                    {k === "pintas"
                      ? "Pintas"
                      : `Maleta ${t.packing.filter((g) => g.packed).length}/${t.packing.length}`}
                  </button>
                ))}
              </div>
              {tab === "pintas" ? <Outfits t={t} /> : <Packing t={t} />}
            </>
          )}
          <DeleteTrip id={t.id} />
        </>
      )}
    </main>
  );
}

function ErrorBox({ t }: { t: TripDetail }) {
  const replan = useReplan(t.id);
  return (
    <div className="mt-6 rounded-2xl bg-terracota/15 p-5">
      <p className="text-sm">{t.planError ?? "No se pudo armar el plan."}</p>
      <button
        onClick={() => replan.mutate()}
        disabled={replan.isPending}
        className="mt-3 rounded-full bg-carbon px-4 py-2 text-sm font-medium text-hueso disabled:opacity-50"
      >
        Intentar de nuevo
      </button>
      {replan.error instanceof ApiError && (
        <p className="mt-2 text-sm text-terracota">{replan.error.message}</p>
      )}
    </div>
  );
}

function Thumb({ g }: { g: TripGarment }) {
  const src = g.thumbUrl ?? g.photoUrl;
  return (
    <Link to={`/closet/g/${g.id}`} className="block w-[4.5rem] shrink-0">
      <div className="aspect-[3/4] overflow-hidden rounded-lg bg-hueso">
        {src && (
          <img
            crossOrigin="anonymous"
            src={src}
            alt={g.code ?? ""}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <span className="mt-0.5 block text-center text-xs font-semibold">{g.code}</span>
    </Link>
  );
}

function Outfits({ t }: { t: TripDetail }) {
  const swap = useSwapDay(t.id);
  const swapping = swap.isPending ? swap.variables : null;
  return (
    <>
      {t.planNote && <p className="mt-4 text-sm opacity-80">{t.planNote}</p>}
      <ul className="mt-4 space-y-3">
        {t.days.map((d) => (
          <li key={d.dayIndex} className="rounded-2xl bg-arena p-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-medium">
                {dayLabel(d.date)} · {TRIP_OCCASION_LABELS[d.occasion]}
              </p>
              {d.outfit && (
                <span className="text-xs opacity-50">
                  {d.outfit.signature.replaceAll("+", " · ")}
                </span>
              )}
            </div>
            {swapping === d.dayIndex ? (
              <p className="animate-pulse py-8 text-center text-sm opacity-60">
                Buscando otra pinta…
              </p>
            ) : d.outfit ? (
              <>
                <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                  {d.outfit.garments.map((g) => (
                    <Thumb key={g.id} g={g} />
                  ))}
                </div>
                {d.why && <p className="mt-2 text-sm opacity-80">{d.why}</p>}
              </>
            ) : (
              <p className="mt-2 text-sm opacity-70">No alcanzó la ropa para este día. {d.why}</p>
            )}
            <button
              onClick={() => swap.mutate(d.dayIndex)}
              disabled={swap.isPending}
              className="mt-2 text-xs underline opacity-60 disabled:no-underline disabled:opacity-30"
            >
              {d.outfit ? "Cambiar esta pinta" : "Intentar otra vez"}
            </button>
          </li>
        ))}
      </ul>
      {swap.isError && (
        <p className="mt-3 text-sm text-terracota">
          {swap.error instanceof ApiError
            ? swap.error.message
            : "No se pudo cambiar la pinta. Intenta de nuevo."}
        </p>
      )}
      {t.gaps.length > 0 && (
        <div className="mt-5 rounded-2xl border border-arena p-4">
          <p className="text-sm font-medium">Le faltó al clóset</p>
          <ul className="mt-1 list-disc pl-5 text-sm opacity-80">
            {t.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Packing({ t }: { t: TripDetail }) {
  const setPacked = useSetPacked(t.id);
  const done = t.packing.filter((g) => g.packed).length;
  return (
    <>
      <p className="mt-4 text-sm opacity-70">
        {done === t.packing.length && t.packing.length > 0
          ? "¡Todo empacado! Buen viaje."
          : `Toca cada prenda al meterla en la maleta. ${t.packing.length - done} por empacar.`}
      </p>
      <ul className="mt-3 space-y-2">
        {t.packing.map((g) => {
          const src = g.thumbUrl ?? g.photoUrl;
          return (
            <li key={g.id}>
              <button
                onClick={() => setPacked.mutate({ garmentId: g.id, packed: !g.packed })}
                className={`flex w-full items-center gap-3 rounded-xl p-2 text-left ${g.packed ? "bg-arena/50" : "bg-arena"}`}
              >
                <div className="h-14 w-11 shrink-0 overflow-hidden rounded-md bg-hueso">
                  {src && (
                    <img
                      crossOrigin="anonymous"
                      src={src}
                      alt=""
                      loading="lazy"
                      className={`h-full w-full object-cover ${g.packed ? "opacity-40" : ""}`}
                    />
                  )}
                </div>
                <span
                  className={`min-w-0 flex-1 text-sm ${g.packed ? "line-through opacity-50" : ""}`}
                >
                  <span className="font-semibold">{g.code}</span>{" "}
                  {g.subcategory ?? (g.category ? CATEGORY_LABELS[g.category] : "")}
                  {g.primaryColor ? ` ${g.primaryColor}` : ""}
                  <span className="block text-xs opacity-60">
                    {g.uses === 1 ? "1 día" : `${g.uses} días`}
                  </span>
                </span>
                <span
                  aria-hidden
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 text-xs ${g.packed ? "border-carbon bg-carbon text-hueso" : "border-carbon/30"}`}
                >
                  {g.packed ? "✓" : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function DeleteTrip({ id }: { id: string }) {
  const del = useDeleteTrip();
  const navigate = useNavigate();
  const [sure, setSure] = useState(false);
  return (
    <div className="mt-10 text-center">
      {sure ? (
        <p className="text-sm">
          ¿Borrar este viaje? Sus pintas dejan de contar para no repetir.{" "}
          <button
            onClick={() =>
              del.mutate(id, { onSuccess: () => navigate("/trips", { replace: true }) })
            }
            className="font-medium text-terracota underline"
          >
            Sí, borrar
          </button>{" "}
          <button onClick={() => setSure(false)} className="underline opacity-60">
            No
          </button>
        </p>
      ) : (
        <button onClick={() => setSure(true)} className="text-sm underline opacity-50">
          Borrar viaje
        </button>
      )}
    </div>
  );
}

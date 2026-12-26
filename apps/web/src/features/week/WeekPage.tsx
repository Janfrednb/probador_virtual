import { useState } from "react";
import { Link } from "react-router";
import { MATCH_OCCASION_LABELS, OCCASIONS, type Occasion } from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import { useMe } from "../me/me.ts";
import {
  mondayOf,
  useCreateWeek,
  useSwapWeekDay,
  useWeek,
  weekDayLabel,
  type Week,
} from "./week.ts";

/** Ocasiones por defecto: entre semana la más frecuente del perfil, sábado salida, domingo libre. */
function defaults(
  weekly: Partial<Record<Occasion, number>> | null | undefined,
): (Occasion | null)[] {
  const weekday =
    (Object.entries(weekly ?? {}) as [Occasion, number][])
      .filter(([o]) => o !== "SALIDA" && o !== "EVENTO")
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? "ESTUDIO";
  return [weekday, weekday, weekday, weekday, weekday, "SALIDA", null];
}

/** Plan semanal (Fase 3): una pinta por día sin repetir lo de arriba en días seguidos. */
export function WeekPage() {
  const [offset, setOffset] = useState(0);
  const start = mondayOf(offset);
  const week = useWeek(start);
  const [editing, setEditing] = useState(false);

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mi semana</h1>
      <div className="mt-3 flex gap-2" role="tablist">
        {["Esta semana", "La próxima"].map((label, i) => (
          <button
            key={label}
            role="tab"
            aria-selected={offset === i}
            onClick={() => {
              setOffset(i);
              setEditing(false);
            }}
            className={`rounded-full px-4 py-1.5 text-sm ${offset === i ? "bg-carbon text-hueso" : "bg-arena"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {week.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : week.data && !editing ? (
        <Plan week={week.data} start={start} onRedo={() => setEditing(true)} />
      ) : (
        <WeekForm
          key={start}
          start={start}
          initial={week.data?.days.map((d) => d.occasion)}
          onDone={() => setEditing(false)}
        />
      )}
    </main>
  );
}

function WeekForm({
  start,
  initial,
  onDone,
}: {
  start: string;
  initial?: (Occasion | null)[];
  onDone: () => void;
}) {
  const me = useMe();
  const [days, setDays] = useState<(Occasion | null)[] | null>(initial ?? null);
  const values = days ?? defaults(me.data?.weeklyOccasions);
  const create = useCreateWeek(start);

  return (
    <form
      className="mt-5"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate({ weekStart: start, days: values }, { onSuccess: onDone });
      }}
    >
      <p className="text-sm opacity-70">¿Qué tienes cada día? La app arma una pinta por día.</p>
      <ul className="mt-3 space-y-2">
        {values.map((occ, i) => (
          <li
            key={i}
            className="flex items-center justify-between gap-3 rounded-2xl bg-arena px-4 py-2.5"
          >
            <span className="text-sm">{weekDayLabel(start, i)}</span>
            <select
              aria-label={`Ocasión del ${weekDayLabel(start, i)}`}
              value={occ ?? ""}
              onChange={(e) => {
                const next = [...values];
                next[i] = (e.target.value || null) as Occasion | null;
                setDays(next);
              }}
              className="rounded-full bg-hueso px-3 py-1.5 text-sm"
            >
              <option value="">Libre</option>
              {OCCASIONS.map((o) => (
                <option key={o} value={o}>
                  {MATCH_OCCASION_LABELS[o]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {create.error && (
        <p className="mt-3 text-sm text-terracota">
          {create.error instanceof ApiError
            ? create.error.message
            : "No se pudo. Intenta de nuevo."}
        </p>
      )}
      <button
        type="submit"
        disabled={create.isPending || !values.some(Boolean)}
        className="mt-5 w-full rounded-full bg-carbon py-3.5 font-medium text-hueso disabled:opacity-50"
      >
        {create.isPending ? "…" : "Armar mi semana"}
      </button>
    </form>
  );
}

function Plan({ week, start, onRedo }: { week: Week; start: string; onRedo: () => void }) {
  const swap = useSwapWeekDay(start);
  const planning = week.planStatus === "PENDING" || week.planStatus === "PROCESSING";

  if (planning)
    return (
      <div className="mt-6 rounded-2xl bg-arena px-4 py-6 text-center text-sm">
        <p className="font-medium">Armando tu semana…</p>
        <p className="mt-1 opacity-60">Tarda unos 30 segundos. Puedes salir y volver.</p>
      </div>
    );
  if (week.planStatus === "ERROR")
    return (
      <div className="mt-6 rounded-2xl bg-terracota/15 px-4 py-4 text-sm">
        <p>{week.planError ?? "No se pudo armar la semana."}</p>
        <button onClick={onRedo} className="mt-3 rounded-full bg-carbon px-4 py-2 text-hueso">
          Intentar de nuevo
        </button>
      </div>
    );

  return (
    <>
      {week.planNote && <p className="mt-4 text-sm opacity-70">{week.planNote}</p>}
      <ul className="mt-4 space-y-3">
        {week.days.map((d, i) => (
          <li key={d.dayIndex} className="rounded-2xl bg-arena p-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-medium">{weekDayLabel(start, i)}</p>
              <span className="text-xs opacity-60">
                {d.occasion ? MATCH_OCCASION_LABELS[d.occasion] : "Libre"}
              </span>
            </div>
            {d.swapping ? (
              <p className="mt-2 text-xs opacity-60">Buscando otra pinta…</p>
            ) : d.outfit ? (
              <>
                <div className="mt-2 flex gap-1.5 overflow-x-auto">
                  {d.outfit.garments.map((g) => (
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
                {d.why && <p className="mt-2 text-xs opacity-70">{d.why}</p>}
                <button
                  onClick={() => swap.mutate({ id: week.id, day: d.dayIndex })}
                  className="mt-2 text-xs underline"
                >
                  Cambiar esta pinta
                </button>
              </>
            ) : d.occasion ? (
              <p className="mt-2 text-xs opacity-60">
                No alcanzó el clóset para este día sin repetir.
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <button onClick={onRedo} className="mt-5 w-full rounded-full bg-arena py-3 text-sm">
        Cambiar los días y rehacer la semana
      </button>
    </>
  );
}

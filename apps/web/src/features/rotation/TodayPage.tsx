import { useState } from "react";
import { Link } from "react-router";
import {
  CATEGORY_LABELS,
  GARMENT_CATEGORIES,
  MATCH_OCCASION_LABELS,
  OCCASIONS,
  type Occasion,
} from "@pv/shared";
import { useGarments } from "../closet/garments.ts";
import type { CardGarment } from "../probador/matches.ts";
import { useCheckIn, useToday, useUndoWear, type TodayOutfit } from "./rotation.ts";

const DAY_LABELS = ["Hoy", "Ayer", "Antier"];

/**
 * "¿Qué te pusiste hoy?" (Fase 4). La meta es registrar en menos de 10 s: la pinta del plan
 * semanal o una reciente con un toque; si no, se tocan las prendas y "Registrar".
 */
export function TodayPage() {
  const today = useToday();
  const checkIn = useCheckIn();
  const undo = useUndoWear();
  const [daysAgo, setDaysAgo] = useState(0);
  const [picking, setPicking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const t = today.data;
  const logs = t?.logs.filter((l) => l.daysAgo === daysAgo) ?? [];

  const register = (
    input: { outfitId?: string; garmentIds?: string[]; occasion?: Occasion; photo?: File },
    label: string,
  ) =>
    checkIn.mutate(
      { ...input, daysAgo },
      {
        onSuccess: () => {
          setDone(label);
          setPicking(false);
          navigator.vibrate?.(15);
        },
      },
    );

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">¿Qué te pusiste?</h1>
      <div className="mt-3 flex gap-1.5" role="tablist">
        {DAY_LABELS.map((l, i) => (
          <button
            key={l}
            role="tab"
            aria-selected={daysAgo === i}
            onClick={() => {
              setDaysAgo(i);
              setDone(null);
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${daysAgo === i ? "bg-carbon text-hueso" : "bg-arena"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {done && (
        <p role="status" className="mt-4 rounded-xl bg-oliva/20 p-3 text-sm">
          Listo: {done} quedó registrada.
        </p>
      )}
      {checkIn.isError && (
        <p role="alert" className="mt-4 rounded-xl bg-terracota/15 p-3 text-sm">
          {checkIn.error.message}
        </p>
      )}

      {logs.length > 0 && (
        <section className="mt-5">
          <h2 className="text-sm font-medium">Registrado</h2>
          <ul className="mt-2 space-y-2">
            {logs.map((l) => (
              <li key={l.id} className="flex items-center gap-3 rounded-2xl bg-white/60 p-2.5">
                <Strip garments={l.garments} />
                <button
                  onClick={() => {
                    setDone(null);
                    undo.mutate(l.id);
                  }}
                  className="ml-auto shrink-0 text-xs text-terracota underline"
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {today.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : picking ? (
        <Picker
          busy={checkIn.isPending}
          onCancel={() => setPicking(false)}
          onSave={(garmentIds, occasion, photo) =>
            register({ garmentIds, occasion, photo }, "la pinta")
          }
        />
      ) : (
        <>
          {daysAgo === 0 && t?.planned && (
            <Quick
              title="La de tu plan de hoy"
              outfits={[t.planned]}
              busy={checkIn.isPending}
              onPick={(o) => register({ outfitId: o.id }, o.name ?? "la pinta del plan")}
              highlight
            />
          )}
          <button
            onClick={() => setPicking(true)}
            className="mt-5 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso"
          >
            Elegir las prendas
          </button>
          {t && t.recent.length > 0 && (
            <Quick
              title="Repetir una reciente"
              outfits={t.recent}
              busy={checkIn.isPending}
              onPick={(o) => register({ outfitId: o.id }, o.name ?? "la pinta")}
            />
          )}
          {t && t.liked.length > 0 && (
            <Quick
              title="De las que te gustaron"
              outfits={t.liked}
              busy={checkIn.isPending}
              onPick={(o) => register({ outfitId: o.id }, o.name ?? "la pinta")}
            />
          )}
        </>
      )}

      <p className="mt-8 text-center text-xs opacity-60">
        Registrar lo que usas alimenta las alertas de{" "}
        <Link to="/rotation" className="underline">
          prendas olvidadas
        </Link>{" "}
        y las{" "}
        <Link to="/stats" className="underline">
          estadísticas
        </Link>
        .
      </p>
    </main>
  );
}

function Strip({ garments }: { garments: CardGarment[] }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto">
      {garments.map((g) => (
        <Thumb key={g.id} g={g} />
      ))}
    </div>
  );
}

function Thumb({ g, size = "h-16 w-12" }: { g: CardGarment; size?: string }) {
  const src = g.cutoutUrl ?? g.thumbUrl;
  return (
    <span className={`relative block ${size} shrink-0 overflow-hidden rounded-lg bg-hueso`}>
      {src && (
        <img
          crossOrigin="anonymous"
          src={src}
          alt=""
          className={`h-full w-full ${g.cutoutUrl ? "object-contain p-0.5" : "object-cover"}`}
        />
      )}
      <span className="absolute bottom-0.5 left-0.5 rounded-full bg-hueso/85 px-1 text-[9px] font-semibold">
        {g.code}
      </span>
    </span>
  );
}

function Quick({
  title,
  outfits,
  busy,
  onPick,
  highlight,
}: {
  title: string;
  outfits: TodayOutfit[];
  busy: boolean;
  onPick: (o: TodayOutfit) => void;
  highlight?: boolean;
}) {
  return (
    <section className="mt-5">
      <h2 className="text-sm font-medium">{title}</h2>
      <ul className="mt-2 space-y-2">
        {outfits.map((o) => (
          <li key={o.id}>
            <button
              disabled={busy}
              onClick={() => onPick(o)}
              aria-label={`Me puse ${o.name ?? o.garments.map((g) => g.code).join(" + ")}`}
              className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left disabled:opacity-50 ${highlight ? "bg-camel text-hueso" : "bg-arena"}`}
            >
              <Strip garments={o.garments} />
              <span className="ml-auto shrink-0 text-xs font-semibold">Me la puse</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Tocar las prendas que se puso (por categoría) y registrar. */
function Picker({
  busy,
  onCancel,
  onSave,
}: {
  busy: boolean;
  onCancel: () => void;
  onSave: (ids: string[], occasion: Occasion | undefined, photo: File | undefined) => void;
}) {
  const garments = useGarments();
  const [selected, setSelected] = useState<string[]>([]);
  const [occasion, setOccasion] = useState<Occasion>();
  const [photo, setPhoto] = useState<File>();
  const active = (garments.data ?? []).filter(
    (g) => g.code && (g.status === "ACTIVE" || g.status === "TO_FIX"),
  );
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <section className="mt-5">
      {GARMENT_CATEGORIES.map((cat) => {
        const list = active.filter((g) => g.category === cat);
        if (list.length === 0) return null;
        return (
          <div key={cat} className="mt-4">
            <h3 className="text-xs font-medium tracking-wide uppercase opacity-60">
              {CATEGORY_LABELS[cat]}
            </h3>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {list.map((g) => {
                const on = selected.includes(g.id);
                return (
                  <button
                    key={g.id}
                    onClick={() => toggle(g.id)}
                    aria-pressed={on}
                    aria-label={`${g.code}${g.name ? ` ${g.name}` : ""}`}
                    className={`rounded-xl p-0.5 ${on ? "bg-carbon" : "bg-transparent"}`}
                  >
                    <Thumb g={g} size="aspect-[3/4] w-full" />
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="mt-5 flex flex-wrap gap-1.5">
        {OCCASIONS.map((o) => (
          <button
            key={o}
            onClick={() => setOccasion(occasion === o ? undefined : o)}
            aria-pressed={occasion === o}
            className={`rounded-full px-3 py-1 text-xs ${occasion === o ? "bg-carbon text-hueso" : "bg-arena"}`}
          >
            {MATCH_OCCASION_LABELS[o]}
          </button>
        ))}
      </div>
      <label className="mt-4 block text-sm">
        <span className="opacity-70">Foto (opcional)</span>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => setPhoto(e.target.files?.[0])}
          className="mt-1 block w-full text-xs"
        />
      </label>
      <div className="sticky bottom-3 mt-5 flex gap-2">
        <button onClick={onCancel} className="rounded-full bg-arena px-4 py-3 text-sm">
          Cancelar
        </button>
        <button
          disabled={selected.length === 0 || busy}
          onClick={() => onSave(selected, occasion, photo)}
          className="flex-1 rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
        >
          {busy ? "Guardando…" : `Registrar${selected.length ? ` (${selected.length})` : ""}`}
        </button>
      </div>
    </section>
  );
}

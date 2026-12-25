import { useRef, useState } from "react";
import { Link } from "react-router";
import { ApiError } from "../../lib/api.ts";
import {
  useAddFavorites,
  useDeleteFavorite,
  useEditTastes,
  useFavorites,
  type FavoriteLook,
  type LearnedTastes,
} from "./favorites.ts";

const MAX_BATCH = 20;

/** Mis pintas favoritas (2.14): fotos de pintas que te gustan → gustos aprendidos e ideas. */
export function FavoritesPage() {
  const fav = useFavorites();
  const add = useAddFavorites();
  const inputRef = useRef<HTMLInputElement>(null);
  const looks = fav.data?.looks ?? [];
  const busy = looks.filter((l) => l.status === "PENDING" || l.status === "PROCESSING").length;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/me/style" className="text-sm opacity-60">
        ← Mi estilo
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mis pintas favoritas</h1>
      <p className="mt-1 text-sm opacity-60">
        Sube fotos de pintas que ya usaste y te encantaron, o de inspiración. La IA reconoce tus
        prendas, aprende qué te gusta y te propone combinaciones nuevas con tu ropa.
      </p>

      <button
        disabled={add.isPending}
        onClick={() => inputRef.current?.click()}
        className="mt-5 w-full rounded-full bg-carbon py-3.5 font-medium text-hueso disabled:opacity-50"
      >
        {add.isPending ? "Subiendo…" : "Subir fotos"}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])].slice(0, MAX_BATCH);
          if (files.length) add.mutate(files);
          e.target.value = "";
        }}
      />
      <p className="mt-1.5 text-center text-xs opacity-50">Hasta {MAX_BATCH} por vez</p>
      {add.data && add.data.failed > 0 && (
        <p className="mt-2 text-sm text-terracota">
          {add.data.failed} foto(s) no se pudieron subir; las demás ya se están analizando.
        </p>
      )}
      {add.error && (
        <p className="mt-2 text-sm text-terracota">
          {add.error instanceof ApiError ? add.error.message : "No se pudo. Intenta de nuevo."}
        </p>
      )}

      {busy > 0 && (
        <p className="mt-4 animate-pulse text-sm opacity-70">
          Analizando {busy} foto{busy === 1 ? "" : "s"}… puedes salir y volver.
        </p>
      )}
      {fav.data?.summarizing && busy === 0 && (
        <p className="mt-4 animate-pulse text-sm opacity-70">Resumiendo tus gustos…</p>
      )}

      {fav.data?.tastes && <Tastes key={fav.data.tastes.actualizado} t={fav.data.tastes} />}

      {looks.length > 0 && (
        <>
          <h2 className="mt-8 text-sm font-medium">Tus fotos ({looks.length})</h2>
          <ul className="mt-2 space-y-3">
            {looks.map((l) => (
              <Look key={l.id} l={l} />
            ))}
          </ul>
        </>
      )}
      {fav.isPending && <p className="mt-6 text-sm opacity-60">Cargando…</p>}
    </main>
  );
}

function Chips({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-xs font-medium opacity-60">{title}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {items.map((x) => (
          <span key={x} className="rounded-full bg-hueso px-2.5 py-1 text-xs">
            {x}
          </span>
        ))}
      </div>
    </div>
  );
}

function Tastes({ t }: { t: LearnedTastes }) {
  const edit = useEditTastes();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(t.resumen);
  return (
    <section className="mt-6 rounded-2xl bg-arena p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-medium">Lo que te gusta</h2>
        <span className="text-xs opacity-50">
          de {t.pintas} pinta{t.pintas === 1 ? "" : "s"}
        </span>
      </div>
      {editing ? (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={600}
            rows={5}
            className="mt-2 w-full rounded-xl bg-hueso p-3 text-sm focus:ring-2 focus:ring-camel focus:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <button
              disabled={edit.isPending || text.trim() === ""}
              onClick={() => edit.mutate(text.trim(), { onSuccess: () => setEditing(false) })}
              className="rounded-full bg-carbon px-4 py-2 text-sm text-hueso disabled:opacity-50"
            >
              Guardar
            </button>
            <button
              onClick={() => {
                setText(t.resumen);
                setEditing(false);
              }}
              className="rounded-full px-4 py-2 text-sm opacity-70"
            >
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm">{t.resumen}</p>
          <button onClick={() => setEditing(true)} className="mt-1 text-xs underline opacity-60">
            Editar este resumen
          </button>
        </>
      )}
      <p className="mt-1 text-xs opacity-50">La app lo usa como contexto cuando te arme pintas.</p>
      <Chips title="Colores" items={t.colores} />
      <Chips title="Siluetas" items={t.siluetas} />
      <Chips title="Combinaciones" items={t.combinaciones} />

      {t.ideas.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium opacity-60">Ideas nuevas con tu ropa</p>
          <ul className="mt-1 space-y-2">
            {t.ideas.map((i) => (
              <li key={i.titulo + i.prendas.join("+")} className="rounded-xl bg-hueso p-3 text-sm">
                <span className="font-medium">{i.titulo}</span>{" "}
                <span className="font-mono text-xs opacity-70">{i.prendas.join(" + ")}</span>
                <p className="mt-0.5 text-xs opacity-70">{i.por_que}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Look({ l }: { l: FavoriteLook }) {
  const del = useDeleteFavorite();
  const r = l.result;
  return (
    <li className="flex gap-3 rounded-2xl bg-arena p-2">
      <div className="h-32 w-24 shrink-0 overflow-hidden rounded-xl bg-hueso">
        {l.photoUrl && (
          <img
            crossOrigin="anonymous"
            src={l.photoUrl}
            alt=""
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <div className="min-w-0 flex-1 py-1 text-sm">
        {l.status === "READY" && r ? (
          <>
            <p className="text-xs opacity-60">
              {r.es_mia ? "Tuya" : "Inspiración"} · {r.estilo}
              {l.outfitId && " · guardada como favorita"}
            </p>
            <ul className="mt-1 space-y-0.5">
              {r.prendas.map((p, i) => (
                <li key={i} className="flex items-baseline gap-1.5">
                  {p.codigo ? (
                    <span className="font-mono text-xs font-semibold">{p.codigo}</span>
                  ) : (
                    <span className="text-[10px] whitespace-nowrap text-terracota">
                      no está en tu clóset
                    </span>
                  )}
                  <span className="truncate text-xs">{p.descripcion}</span>
                </li>
              ))}
            </ul>
          </>
        ) : l.status === "ERROR" ? (
          <p className="text-xs text-terracota">No se pudo analizar esta foto.</p>
        ) : (
          <p className="animate-pulse text-xs opacity-60">Analizando…</p>
        )}
        <button
          disabled={del.isPending}
          onClick={() => del.mutate(l.id)}
          className="mt-2 text-xs underline opacity-50"
        >
          Quitar
        </button>
      </div>
    </li>
  );
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { CATEGORY_LABELS } from "@pv/shared";
import { takeSharedItems } from "./share.ts";
import { ApiError } from "../../lib/api.ts";
import {
  useAddFavorites,
  useAddFromUrl,
  useDeleteFavorite,
  useRecreate,
  useSaveRecreation,
  useEditTastes,
  useFavorites,
  type FavoriteLook,
  type LearnedTastes,
} from "./favorites.ts";

const MAX_BATCH = 20;

type Filter = "all" | "inspo" | "mine";

/**
 * Inspiración (2.14 + ajustes antes de la Fase 5): fotos de pintas de Pinterest, redes o propias,
 * desde la galería, un enlace o "Compartir" en otra app. La IA reconoce tus prendas, aprende tus
 * gustos y arma algo parecido con tu clóset.
 */
export function FavoritesPage() {
  const fav = useFavorites();
  const add = useAddFavorites();
  const fromUrl = useAddFromUrl();
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [params, setParams] = useSearchParams();
  const all = fav.data?.looks ?? [];
  const looks = all.filter((l) =>
    filter === "all" ? true : filter === "mine" ? l.result?.es_mia : l.result && !l.result.es_mia,
  );
  const busy = all.filter((l) => l.status === "PENDING" || l.status === "PROCESSING").length;

  // Llegó algo desde "Compartir" en otra app (Pinterest, Instagram, la galería).
  const shared = params.get("shared");
  useEffect(() => {
    if (!shared) return;
    setParams({}, { replace: true });
    void takeSharedItems().then(({ files, url: link }) => {
      if (files.length > 0) add.mutate(files);
      else if (link) fromUrl.mutate(link);
    });
    // Solo al llegar con ?shared: las mutaciones son estables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

  const submitUrl = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) fromUrl.mutate(url.trim(), { onSuccess: () => setUrl("") });
  };

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Inspiración</h1>
      <p className="mt-1 text-sm opacity-60">
        Pintas que te gustan: de Pinterest, Instagram, una tienda o fotos tuyas. La IA reconoce tus
        prendas, aprende tu gusto y arma algo parecido con tu clóset.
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
      <p className="mt-1.5 text-center text-xs opacity-50">
        Hasta {MAX_BATCH} por vez · capturas de pantalla también sirven
      </p>
      <form onSubmit={submitUrl} className="mt-4 flex gap-2">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          inputMode="url"
          placeholder="Pega un enlace (Pinterest, tienda…)"
          aria-label="Enlace de la pinta"
          className="min-w-0 flex-1 rounded-full bg-arena px-4 py-2.5 text-sm"
        />
        <button
          disabled={fromUrl.isPending || !url.trim()}
          className="rounded-full bg-carbon px-4 text-sm text-hueso disabled:opacity-40"
        >
          {fromUrl.isPending ? "…" : "Traer"}
        </button>
      </form>
      {fromUrl.isError && (
        <p role="alert" className="mt-2 text-sm text-terracota">
          {fromUrl.error.message}
        </p>
      )}
      <p className="mt-1.5 text-xs opacity-50">
        En el celular también puedes tocar <strong>Compartir</strong> en Pinterest o en tu galería y
        elegir Probador (con la app instalada en la pantalla de inicio).
      </p>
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

      {all.length > 0 && (
        <>
          <div className="mt-8 flex items-center gap-1.5" role="tablist">
            {(
              [
                ["all", `Todas (${all.length})`],
                ["inspo", "Inspiración"],
                ["mine", "Mías"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={`rounded-full px-3 py-1 text-xs ${filter === k ? "bg-carbon text-hueso" : "bg-arena"}`}
              >
                {label}
              </button>
            ))}
          </div>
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
    <li className="rounded-2xl bg-arena p-2">
      <div className="flex gap-3">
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
          {l.sourceUrl && (
            <a
              href={l.sourceUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-1 block truncate text-[11px] underline opacity-50"
            >
              {new URL(l.sourceUrl).hostname.replace(/^www\./, "")}
            </a>
          )}
          <button
            disabled={del.isPending}
            onClick={() => del.mutate(l.id)}
            className="mt-2 text-xs underline opacity-50"
          >
            Quitar
          </button>
        </div>
      </div>
      {l.status === "READY" && <RecreateBlock l={l} />}
    </li>
  );
}

/** "Algo parecido con mi clóset": pintas con tus prendas y lo que faltaría. */
function RecreateBlock({ l }: { l: FavoriteLook }) {
  const recreate = useRecreate();
  const save = useSaveRecreation();
  const [saved, setSaved] = useState<number[]>([]);
  const busy = recreate.isPending || l.recreationStatus === "PROCESSING";
  const rec = l.recreation;
  if (busy)
    return (
      <p role="status" className="mt-2 animate-pulse px-1 pb-1 text-xs opacity-70">
        Buscando en tu clóset algo parecido…
      </p>
    );
  if (!rec)
    return (
      <div className="mt-2 px-1 pb-1">
        <button
          onClick={() => recreate.mutate(l.id)}
          className="w-full rounded-full bg-carbon py-2 text-xs font-medium text-hueso"
        >
          Armar algo parecido con mi clóset
        </button>
        {(recreate.isError || l.recreationStatus === "ERROR") && (
          <p className="mt-1 text-xs text-terracota">
            {recreate.error?.message ?? "No se pudo. Intenta de nuevo."}
          </p>
        )}
      </div>
    );
  return (
    <div className="mt-2 space-y-2 px-1 pb-1">
      {rec.outfits.length === 0 && (
        <p className="text-xs opacity-70">Con lo que tienes no sale algo parecido.</p>
      )}
      {rec.outfits.map((o, i) => (
        <div key={i} className="rounded-xl bg-hueso/70 p-2">
          <div className="flex gap-1.5 overflow-x-auto">
            {o.garments.map((g) => {
              const src = g.cutoutUrl ?? g.thumbUrl;
              return (
                <Link
                  key={g.id}
                  to={`/closet/g/${g.id}`}
                  className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-hueso"
                >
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
                </Link>
              );
            })}
          </div>
          <p className="mt-1 text-xs">
            <span className="font-medium">
              {"●".repeat(o.similarity)}
              {"○".repeat(5 - o.similarity)}
            </span>{" "}
            {o.why}
          </p>
          <button
            disabled={saved.includes(i) || save.isPending}
            onClick={() =>
              save.mutate({ id: l.id, index: i }, { onSuccess: () => setSaved((s) => [...s, i]) })
            }
            className="mt-1 text-xs font-medium underline disabled:no-underline disabled:opacity-60"
          >
            {saved.includes(i) ? "Guardada ♥" : "Guardar esta pinta"}
          </button>
        </div>
      ))}
      {rec.missing.length > 0 && (
        <div className="text-xs">
          <p className="font-medium">Para que quede más fiel te faltaría:</p>
          <ul className="mt-0.5 list-disc pl-4">
            {rec.missing.map((m, i) => (
              <li key={i}>
                {m.description}{" "}
                <span className="opacity-60">({CATEGORY_LABELS[m.category].toLowerCase()})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rec.tip && <p className="text-xs italic">{rec.tip}</p>}
    </div>
  );
}

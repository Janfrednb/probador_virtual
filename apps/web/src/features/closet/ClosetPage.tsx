import { useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  CATEGORY_LABELS,
  CATEGORY_PREFIX,
  GARMENT_CATEGORIES,
  normalizeCode,
  searchByCode,
} from "@pv/shared";
import { useMe } from "../me/me.ts";
import { useBodyPhotos } from "../photos/bodyPhotos.ts";
import { useGarments } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";

export function ClosetPage() {
  const me = useMe();
  const bodyPhotos = useBodyPhotos();
  const photosDone = bodyPhotos.data?.length ?? 4;
  const garments = useGarments();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const hits = q.trim() ? searchByCode(garments.data ?? [], q) : null;

  const countBy = (cat: string) => garments.data?.filter((g) => g.category === cat).length ?? 0;
  const total = garments.data?.length ?? 0;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-28">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {me.data?.displayName ? `Clóset de ${me.data.displayName}` : "Mi clóset"}
          </h1>
          <p className="text-sm opacity-60">
            {me.isPending ? "…" : me.isError ? "Sin conexión con la API" : me.data.city}
            {garments.data ? ` · ${total} ${total === 1 ? "prenda" : "prendas"}` : ""}
          </p>
        </div>
        <Link to="/me" className="text-sm underline opacity-60">
          Mis datos
        </Link>
      </header>

      {photosDone < 4 && (
        <Link
          to="/me/photos"
          className="mt-5 flex items-center justify-between rounded-2xl bg-camel/20 px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">Toma tus fotos de cuerpo y cara</span>
            <span className="block text-xs opacity-70">
              {photosDone} de 4 · las necesita tu perfil de estilo
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      <form
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          const exact = hits?.find((g) => g.code === normalizeCode(q));
          if (exact) navigate(`/closet/g/${exact.id}`);
        }}
      >
        <input
          type="search"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="Buscar por código: C14, P4…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full rounded-full bg-arena px-4 py-2.5 text-sm placeholder:opacity-50 focus:ring-2 focus:ring-camel focus:outline-none"
        />
      </form>

      {hits ? (
        hits.length === 0 ? (
          <p className="mt-6 text-sm opacity-60">Ninguna prenda con el código “{q.trim()}”.</p>
        ) : (
          <ul className="mt-5 grid grid-cols-3 gap-2">
            {hits.slice(0, 30).map((g) => (
              <li key={g.id}>
                <GarmentThumb g={g} />
              </li>
            ))}
          </ul>
        )
      ) : (
        <ul className="mt-6 grid grid-cols-2 gap-3">
          {GARMENT_CATEGORIES.map((cat) => {
            const n = countBy(cat);
            const first = garments.data?.find(
              (g) => g.category === cat && (g.thumbUrl ?? g.photoUrl),
            );
            const cover = first?.thumbUrl ?? first?.photoUrl;
            return (
              <li key={cat}>
                <Link
                  to={`/closet/c/${cat}`}
                  className="relative block overflow-hidden rounded-2xl bg-arena p-4 active:scale-[0.98]"
                >
                  {cover && (
                    <img
                      crossOrigin="anonymous"
                      src={cover}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover opacity-25"
                    />
                  )}
                  <span className="relative text-xs font-semibold text-camel">
                    {CATEGORY_PREFIX[cat]}
                  </span>
                  <p className="relative mt-1 text-sm font-medium">{CATEGORY_LABELS[cat]}</p>
                  <p className="relative mt-2 text-xs opacity-60">
                    {garments.isPending ? "…" : `${n} ${n === 1 ? "prenda" : "prendas"}`}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {!hits && (
        <p className="mt-6 text-center">
          <Link to="/closet/archived" className="text-sm underline opacity-60">
            Vendidas y regaladas
          </Link>
        </p>
      )}

      <Link
        to="/closet/add"
        className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto block max-w-md rounded-full bg-carbon py-3.5 text-center text-sm font-medium text-hueso shadow-lg"
      >
        + Agregar prendas
      </Link>
    </main>
  );
}

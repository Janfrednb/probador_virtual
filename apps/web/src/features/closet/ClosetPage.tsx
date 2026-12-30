import { useState } from "react";
import { canRemoveBg } from "../cutout/removeBg.ts";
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
import { searchByName, useGarments, useTagPending } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";
import { useAlerts, useToday } from "../rotation/rotation.ts";
import { useCategories } from "./categories.ts";

export function ClosetPage() {
  const me = useMe();
  const bodyPhotos = useBodyPhotos();
  const photosDone = bodyPhotos.data?.length ?? 4;
  const garments = useGarments();
  const today = useToday();
  const cats = useCategories();
  const alerts = useAlerts();
  const wornToday = today.data?.logs.some((l) => l.daysAgo === 0) ?? false;
  const forgotten = alerts.data?.length ?? 0;
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const hits = q.trim()
    ? (() => {
        const byCode = searchByCode(garments.data ?? [], q);
        const seen = new Set(byCode.map((g) => g.id));
        return [...byCode, ...searchByName(garments.data ?? [], q).filter((g) => !seen.has(g.id))];
      })()
    : null;

  const countBy = (cat: string) => garments.data?.filter((g) => g.category === cat).length ?? 0;
  const total = garments.data?.length ?? 0;
  const noCutout =
    garments.data?.filter((g) => g.code && g.status === "ACTIVE" && g.cutoutStatus === "PENDING")
      .length ?? 0;
  // Nuevas (DRAFT) en cola o en proceso: la IA las está revisando.
  const tagging =
    garments.data?.filter(
      (g) => g.tagStatus === "PROCESSING" || (g.status === "DRAFT" && g.tagStatus === "PENDING"),
    ).length ?? 0;
  const untagged =
    garments.data?.filter(
      (g) => (g.status !== "DRAFT" && g.tagStatus === "PENDING") || g.tagStatus === "ERROR",
    ).length ?? 0;
  const tagPending = useTagPending();
  const toReview =
    garments.data?.filter((g) => g.status === "DRAFT" && g.tagStatus === "READY").length ?? 0;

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

      {total > 0 && (
        <Link
          to="/today"
          className={`mt-5 flex items-center justify-between rounded-2xl px-4 py-3.5 ${wornToday ? "bg-oliva/20" : "bg-carbon text-hueso"}`}
        >
          <span>
            <span className="block text-sm font-semibold">
              {wornToday ? "Hoy ya quedó registrado ✓" : "¿Qué te pusiste hoy?"}
            </span>
            <span className="block text-xs opacity-80">
              {wornToday ? "Toca para agregar o cambiar" : "Regístralo en unos segundos"}
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {forgotten > 0 && (
        <Link
          to="/rotation"
          role="status"
          className="mt-2 flex items-center justify-between rounded-2xl bg-terracota/15 px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">
              {forgotten === 1
                ? "1 prenda sin usar hace rato"
                : `${forgotten} prendas sin usar hace rato`}
            </span>
            <span className="block text-xs opacity-70">
              Pruébalas, arréglalas o sácalas del clóset
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {total > 0 && (
        <Link
          to="/probador"
          className="mt-2 flex items-center justify-between rounded-2xl bg-camel px-4 py-3.5 text-hueso"
        >
          <span>
            <span className="block text-sm font-semibold">Probador</span>
            <span className="block text-xs opacity-85">
              Desliza pintas armadas con tu clóset: ♥ las guarda y la app aprende tu gusto
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {total > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <Link to="/chat" className="rounded-2xl bg-carbon px-4 py-3 font-medium text-hueso">
            Tu asesor
            <span className="block text-xs font-normal opacity-80">
              Dile qué no te gusta o pide ideas
            </span>
          </Link>
          <Link to="/favorites" className="rounded-2xl bg-arena px-4 py-3 font-medium">
            Inspiración
            <span className="block text-xs font-normal opacity-70">
              Pinterest, redes o tus fotos
            </span>
          </Link>
          <Link
            to="/shopping"
            className="col-span-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3 font-medium"
          >
            <span>
              Compras
              <span className="block text-xs font-normal opacity-70">
                Qué comprar primero dentro de tu presupuesto · ¿Lo compro?
              </span>
            </span>
            <span aria-hidden>→</span>
          </Link>
          <Link
            to="/hair"
            className="col-span-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3 font-medium"
          >
            <span>
              Pelo y barba
              <span className="block text-xs font-normal opacity-70">
                Tu corte, la tarjeta para el barbero y el antes y después
              </span>
            </span>
            <span aria-hidden>→</span>
          </Link>
        </div>
      )}

      {total > 0 && (
        <Link
          to="/week"
          className="mt-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">Mi semana</span>
            <span className="block text-xs opacity-70">
              Una pinta por día sin repetir la de arriba en días seguidos
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {total > 0 && (
        <Link
          to="/trips"
          className="mt-2 flex items-center justify-between rounded-2xl bg-carbon px-4 py-3 text-hueso"
        >
          <span>
            <span className="block text-sm font-medium">¿Te vas de viaje?</span>
            <span className="block text-xs opacity-70">
              La app arma una pinta por día y te dice qué empacar
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {total > 0 && (
        <Link
          to="/evaluate"
          className="mt-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">¿Cómo me queda esta pinta?</span>
            <span className="block text-xs opacity-70">
              Tómate una foto y la IA te dice qué funciona y qué ajustar
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {total > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <Link to="/stats" className="rounded-2xl bg-arena px-4 py-3 font-medium">
            Estadísticas
            <span className="block text-xs font-normal opacity-70">
              Más usadas, llave, huérfanas
            </span>
          </Link>
          <Link to="/rotation?tab=out" className="rounded-2xl bg-arena px-4 py-3 font-medium">
            Salir de la ropa
            <span className="block text-xs font-normal opacity-70">Vender o regalar</span>
          </Link>
        </div>
      )}

      {canRemoveBg && noCutout > 0 && (
        <Link
          to="/closet/cutouts"
          className="mt-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">
              Quitar el fondo a {noCutout} prenda{noCutout === 1 ? "" : "s"}
            </span>
            <span className="block text-xs opacity-70">Se hace en tu celular, gratis</span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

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

      {toReview > 0 && (
        <Link
          to="/closet/review"
          className="mt-5 flex items-center justify-between rounded-2xl bg-camel/25 px-4 py-3"
        >
          <span>
            <span className="block text-sm font-medium">
              {toReview} {toReview === 1 ? "prenda por confirmar" : "prendas por confirmar"}
            </span>
            <span className="block text-xs opacity-70">
              La IA cree que están en otra categoría; un toque y reciben su código
            </span>
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}

      {(tagging > 0 || untagged > 0) && (
        <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl bg-oliva/15 px-4 py-3">
          <span>
            <span className="block text-sm font-medium">
              {tagging > 0
                ? `Etiquetando ${tagging} ${tagging === 1 ? "prenda" : "prendas"}…`
                : `${untagged} ${untagged === 1 ? "prenda sin etiquetar" : "prendas sin etiquetar"}`}
            </span>
            <span className="block text-xs opacity-70">
              La IA llena tipo, color, tela y formalidad; las necesita para armar tus pintas
            </span>
          </span>
          {tagging === 0 && (
            <button
              onClick={() => tagPending.mutate()}
              disabled={tagPending.isPending}
              className="shrink-0 rounded-full bg-carbon px-3.5 py-2 text-xs font-medium text-hueso disabled:opacity-50"
            >
              {tagPending.isPending ? "…" : "Etiquetar"}
            </button>
          )}
        </div>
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
          autoCapitalize="none"
          autoComplete="off"
          placeholder="Buscar por código o nombre: C14, boda…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full rounded-full bg-arena px-4 py-2.5 text-sm placeholder:opacity-50 focus:ring-2 focus:ring-camel focus:outline-none"
        />
      </form>

      {hits ? (
        hits.length === 0 ? (
          <p className="mt-6 text-sm opacity-60">
            Ninguna prenda con el código o nombre “{q.trim()}”.
          </p>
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
          {cats.data?.map((c) => {
            const first = garments.data?.find(
              (g) => g.customCategoryId === c.id && (g.thumbUrl ?? g.photoUrl),
            );
            const cover = first?.thumbUrl ?? first?.photoUrl;
            const n = garments.data
              ? garments.data.filter((g) => g.customCategoryId === c.id).length
              : c.count;
            return (
              <li key={c.id}>
                <Link
                  to={`/closet/k/${c.id}`}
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
                    {CATEGORY_PREFIX[c.base]}
                  </span>
                  <p className="relative mt-1 text-sm font-medium">{c.name}</p>
                  <p className="relative mt-2 text-xs opacity-60">
                    {n} {n === 1 ? "prenda" : "prendas"}
                  </p>
                </Link>
              </li>
            );
          })}
          <li>
            <Link
              to="/closet/categories"
              className="flex h-full min-h-24 items-center justify-center rounded-2xl border-2 border-dashed border-arena p-4 text-sm font-medium opacity-80"
            >
              + Nueva categoría
            </Link>
          </li>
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

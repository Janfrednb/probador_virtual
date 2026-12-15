import { useMemo } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import {
  CATEGORY_LABELS,
  FIT_LABELS,
  GARMENT_CATEGORIES,
  GARMENT_FITS,
  GARMENT_STATUSES,
  STATUS_LABELS,
  type GarmentCategory,
} from "@pv/shared";
import { useGarments, type Garment } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";

/** Filtros en la URL (?status=&color=&fit=): sobreviven a ir al detalle y volver. */
type FilterKey = "status" | "color" | "fit";

const valueOf: Record<FilterKey, (g: Garment) => string | null> = {
  status: (g) => g.status,
  color: (g) => g.primaryColor,
  fit: (g) => g.fit,
};

export function CategoryPage() {
  const { category } = useParams();
  const [params, setParams] = useSearchParams();
  const garments = useGarments();

  const valid = GARMENT_CATEGORIES.includes(category as GarmentCategory);
  const cat = category as GarmentCategory;
  const all = useMemo(
    () => garments.data?.filter((g) => g.category === cat) ?? [],
    [garments.data, cat],
  );

  const active = (k: FilterKey) => params.get(k);
  const items = all.filter((g) =>
    (["status", "color", "fit"] as const).every((k) => !active(k) || valueOf[k](g) === active(k)),
  );

  // Solo se ofrecen las opciones que existen en esta categoría.
  const options = (k: FilterKey, order: readonly string[] = []) => {
    const present = [...new Set(all.map(valueOf[k]).filter((v): v is string => !!v))];
    return order.length
      ? order.filter((v) => present.includes(v))
      : present.sort((a, b) => a.localeCompare(b, "es"));
  };
  const statusOpts = options("status", GARMENT_STATUSES);
  const colorOpts = options("color");
  const fitOpts = options("fit", GARMENT_FITS);

  const toggle = (k: FilterKey, v: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (next.get(k) === v) next.delete(k);
        else next.set(k, v);
        return next;
      },
      { replace: true },
    );
  const anyFilter = (["status", "color", "fit"] as const).some(active);

  if (!valid) return <Navigate to="/closet" replace />;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-28">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <div className="mt-2 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">{CATEGORY_LABELS[cat]}</h1>
        {garments.data && (
          <span className="text-sm opacity-60">
            {anyFilter ? `${items.length} de ${all.length}` : all.length}
          </span>
        )}
      </div>

      {(statusOpts.length > 1 || colorOpts.length > 0 || fitOpts.length > 0) && (
        <div className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
          {statusOpts.length > 1 &&
            statusOpts.map((v) => (
              <Chip key={`s${v}`} on={active("status") === v} onClick={() => toggle("status", v)}>
                {STATUS_LABELS[v as keyof typeof STATUS_LABELS]}
              </Chip>
            ))}
          {colorOpts.map((v) => (
            <Chip key={`c${v}`} on={active("color") === v} onClick={() => toggle("color", v)}>
              {v}
            </Chip>
          ))}
          {fitOpts.map((v) => (
            <Chip key={`f${v}`} on={active("fit") === v} onClick={() => toggle("fit", v)}>
              {FIT_LABELS[v as keyof typeof FIT_LABELS]}
            </Chip>
          ))}
        </div>
      )}

      {garments.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : garments.isError ? (
        <p className="mt-6 text-sm text-terracota">No se pudo cargar el inventario.</p>
      ) : all.length === 0 ? (
        <p className="mt-6 text-sm opacity-60">Todavía no hay prendas en esta categoría.</p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm opacity-60">
          Ninguna prenda con esos filtros.{" "}
          <button className="underline" onClick={() => setParams({}, { replace: true })}>
            Quitar filtros
          </button>
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-3 gap-2">
          {items.map((g) => (
            <li key={g.id}>
              <GarmentThumb g={g} />
            </li>
          ))}
        </ul>
      )}

      <Link
        to={`/closet/add?category=${cat}`}
        className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto block max-w-md rounded-full bg-carbon py-3.5 text-center text-sm font-medium text-hueso shadow-lg"
      >
        + Agregar a {CATEGORY_LABELS[cat].toLowerCase()}
      </Link>
    </main>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`shrink-0 rounded-full px-3 py-1.5 text-sm capitalize ${on ? "bg-carbon text-hueso" : "bg-arena"}`}
    >
      {children}
    </button>
  );
}

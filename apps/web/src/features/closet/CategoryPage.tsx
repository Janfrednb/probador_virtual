import { useMemo, useState } from "react";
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
import { useDeleteGarments, useGarments, type Garment } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";
import { useCategories } from "./categories.ts";

/** Filtros en la URL (?status=&color=&fit=): sobreviven a ir al detalle y volver. */
type FilterKey = "status" | "color" | "fit";

const valueOf: Record<FilterKey, (g: Garment) => string | null> = {
  status: (g) => g.status,
  color: (g) => g.primaryColor,
  fit: (g) => g.fit,
};

export function CategoryPage() {
  const { category, customId } = useParams();
  const cats = useCategories();
  const custom = customId ? cats.data?.find((c) => c.id === customId) : undefined;
  const [params, setParams] = useSearchParams();
  const garments = useGarments();
  const del = useDeleteGarments();
  // Modo selección para borrar varias (p. ej. fotos subidas dos veces).
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const toggleSelected = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
    setConfirm(false);
  };

  const valid = customId
    ? cats.isPending || !!custom
    : GARMENT_CATEGORIES.includes(category as GarmentCategory);
  const cat = (custom?.base ?? category) as GarmentCategory;
  const all = useMemo(
    () =>
      garments.data?.filter((g) =>
        customId ? g.customCategoryId === customId : g.category === cat,
      ) ?? [],
    [garments.data, cat, customId],
  );
  // En el tipo base se ofrecen sus categorías propias como atajo.
  const subs = customId ? [] : (cats.data?.filter((c) => c.base === cat) ?? []);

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
        <h1 className="text-2xl font-semibold tracking-tight">
          {custom?.name ?? (customId ? "…" : CATEGORY_LABELS[cat])}
        </h1>
        <span className="flex items-baseline gap-3">
          {garments.data && (
            <span className="text-sm opacity-60">
              {anyFilter ? `${items.length} de ${all.length}` : all.length}
            </span>
          )}
          {all.length > 0 && (
            <button
              type="button"
              onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              className="text-sm underline"
            >
              {selecting ? "Cancelar" : "Seleccionar"}
            </button>
          )}
        </span>
      </div>
      {custom && (
        <p className="text-xs opacity-60">
          Tipo: {CATEGORY_LABELS[custom.base]} ·{" "}
          <Link to="/closet/categories" className="underline">
            editar
          </Link>
        </p>
      )}
      {subs.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {subs.map((c) => (
            <Link
              key={c.id}
              to={`/closet/k/${c.id}`}
              className="rounded-full bg-arena px-3 py-1 text-xs"
            >
              {c.name} · {c.count}
            </Link>
          ))}
        </div>
      )}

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
              <GarmentThumb
                g={g}
                select={
                  selecting
                    ? { selected: selected.has(g.id), onToggle: () => toggleSelected(g.id) }
                    : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}

      {selecting ? (
        <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
          {confirm ? (
            <div className="rounded-2xl bg-hueso p-4 text-sm shadow-lg ring-1 ring-carbon/10">
              <p className="font-medium">
                ¿Borrar {selected.size} prenda{selected.size === 1 ? "" : "s"} para siempre?
              </p>
              <p className="mt-1 opacity-70">
                Se borran sus fotos y datos, y las pintas guardadas que las usan.
              </p>
              {del.isError && (
                <p className="mt-2 text-terracota">No se pudo borrar. Intenta de nuevo.</p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirm(false)}
                  disabled={del.isPending}
                  className="rounded-full bg-arena py-2.5"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={del.isPending}
                  onClick={() => del.mutate([...selected], { onSuccess: stopSelecting })}
                  className="rounded-full bg-terracota py-2.5 font-medium text-hueso disabled:opacity-60"
                >
                  {del.isPending ? "Borrando…" : "Sí, borrar"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={() => setConfirm(true)}
              className="w-full rounded-full bg-terracota py-3.5 text-sm font-medium text-hueso shadow-lg disabled:opacity-40"
            >
              {selected.size === 0
                ? "Toca las prendas que quieres borrar"
                : `Borrar ${selected.size} prenda${selected.size === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      ) : (
        <Link
          to={`/closet/add?category=${cat}${custom ? `&k=${custom.id}` : ""}`}
          className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto block max-w-md rounded-full bg-carbon py-3.5 text-center text-sm font-medium text-hueso shadow-lg"
        >
          + Agregar a {CATEGORY_LABELS[cat].toLowerCase()}
        </Link>
      )}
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

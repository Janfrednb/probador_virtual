import { Link, Navigate, useParams } from "react-router";
import { CATEGORY_LABELS, GARMENT_CATEGORIES, STATUS_LABELS, type GarmentCategory } from "@pv/shared";
import { useGarments } from "./garments.ts";

export function CategoryPage() {
  const { category } = useParams();
  const garments = useGarments();

  if (!GARMENT_CATEGORIES.includes(category as GarmentCategory)) return <Navigate to="/closet" replace />;
  const cat = category as GarmentCategory;
  const items = garments.data?.filter((g) => g.category === cat) ?? [];

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-28">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{CATEGORY_LABELS[cat]}</h1>

      {garments.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : garments.isError ? (
        <p className="mt-6 text-sm text-terracota">No se pudo cargar el inventario.</p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm opacity-60">Todavía no hay prendas en esta categoría.</p>
      ) : (
        <ul className="mt-5 grid grid-cols-3 gap-2">
          {items.map((g) => (
            <li key={g.id} className="overflow-hidden rounded-xl bg-arena">
              <div className="aspect-[3/4] bg-arena">
                {g.photoUrl && (
                  <img src={g.photoUrl} alt={g.code ?? ""} loading="lazy" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="flex items-baseline justify-between px-2 py-1.5">
                <span className="text-sm font-semibold">{g.code}</span>
                {g.status !== "ACTIVE" && <span className="text-[10px] opacity-60">{STATUS_LABELS[g.status]}</span>}
              </div>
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

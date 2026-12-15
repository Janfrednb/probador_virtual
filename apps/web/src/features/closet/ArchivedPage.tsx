import { Link } from "react-router";
import { useArchivedGarments } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";

/** Vendidas y regaladas (1.13): fuera del inventario activo, pero se conservan. */
export function ArchivedPage() {
  const garments = useArchivedGarments();
  const items = garments.data ?? [];
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Vendidas y regaladas</h1>
      <p className="mt-1 text-sm opacity-60">
        Ya no aparecen en tu inventario ni en los outfits. Sus códigos no se reutilizan. Si alguna
        vuelve, ábrela y márcala como activa.
      </p>
      {garments.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : garments.isError ? (
        <p className="mt-6 text-sm text-terracota">No se pudieron cargar.</p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm opacity-60">
          Todavía no has vendido ni regalado ninguna prenda.
        </p>
      ) : (
        <ul className="mt-5 grid grid-cols-3 gap-2">
          {items.map((g) => (
            <li key={g.id}>
              <GarmentThumb g={g} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

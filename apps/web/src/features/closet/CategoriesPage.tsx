import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CATEGORY_LABELS, GARMENT_CATEGORIES, type GarmentCategory } from "@pv/shared";
import {
  BASE_HINTS,
  useCategories,
  useCreateCategory,
  useDeleteCategory,
  useUpdateCategory,
  type ClosetCategory,
} from "./categories.ts";

/** Crear y editar categorías propias, sin tocar código. */
export function CategoriesPage() {
  const cats = useCategories();
  const create = useCreateCategory();
  const [name, setName] = useState("");
  const [base, setBase] = useState<GarmentCategory>("TOP");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name, base }, { onSuccess: () => setName("") });
  };

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mis categorías</h1>
      <p className="mt-1 text-sm opacity-60">
        Crea las que te falten (buzos tejidos, bolsos, sandalias…). El tipo le dice a la app dónde
        va en el cuerpo para armar las pintas.
      </p>

      <form onSubmit={submit} className="mt-5 rounded-2xl bg-arena p-4">
        <label className="block text-sm font-medium">
          Nombre
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej. Buzos tejidos"
            maxLength={40}
            className="mt-1 block w-full rounded-xl bg-hueso px-3 py-2.5 font-normal"
          />
        </label>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">¿Qué tipo de prenda es?</legend>
          <div className="mt-2 space-y-1.5">
            {GARMENT_CATEGORIES.map((c) => (
              <label
                key={c}
                className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ${base === c ? "bg-carbon text-hueso" : "bg-hueso"}`}
              >
                <input
                  type="radio"
                  name="base"
                  value={c}
                  checked={base === c}
                  onChange={() => setBase(c)}
                  className="sr-only"
                />
                {BASE_HINTS[c]}
              </label>
            ))}
          </div>
        </fieldset>
        {create.isError && (
          <p role="alert" className="mt-3 text-sm text-terracota">
            {create.error.message}
          </p>
        )}
        <button
          disabled={create.isPending || name.trim().length < 2}
          className="mt-4 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
        >
          {create.isPending ? "Creando…" : "Crear categoría"}
        </button>
      </form>

      {cats.data && cats.data.length > 0 && (
        <ul className="mt-6 space-y-2">
          {cats.data.map((c) => (
            <CategoryRow key={c.id} c={c} />
          ))}
        </ul>
      )}
    </main>
  );
}

function CategoryRow({ c }: { c: ClosetCategory }) {
  const update = useUpdateCategory();
  const del = useDeleteCategory();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.name);
  const [base, setBase] = useState(c.base);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!editing)
    return (
      <li className="flex items-center gap-3 rounded-2xl bg-white/60 px-4 py-3">
        <Link to={`/closet/k/${c.id}`} className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{c.name}</span>
          <span className="block text-xs opacity-60">
            {CATEGORY_LABELS[c.base]} · {c.count} {c.count === 1 ? "prenda" : "prendas"}
          </span>
        </Link>
        <button onClick={() => setEditing(true)} className="text-xs underline opacity-70">
          Editar
        </button>
      </li>
    );

  return (
    <li className="rounded-2xl bg-white/60 p-4 text-sm">
      <label className="block">
        Nombre
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          className="mt-1 block w-full rounded-xl bg-hueso px-3 py-2"
        />
      </label>
      <label className="mt-3 block">
        Tipo
        <select
          value={base}
          onChange={(e) => setBase(e.target.value as GarmentCategory)}
          className="mt-1 block w-full rounded-xl bg-hueso px-3 py-2"
        >
          {GARMENT_CATEGORIES.map((x) => (
            <option key={x} value={x}>
              {BASE_HINTS[x]}
            </option>
          ))}
        </select>
      </label>
      {base !== c.base && c.count > 0 && (
        <p className="mt-2 text-xs">
          Sus {c.count} prendas cambian de tipo y reciben un código nuevo.
        </p>
      )}
      {(update.isError || del.isError) && (
        <p role="alert" className="mt-2 text-xs text-terracota">
          {(update.error ?? del.error)?.message}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button
          disabled={update.isPending}
          onClick={() =>
            update.mutate(
              {
                id: c.id,
                ...(name !== c.name ? { name } : {}),
                ...(base !== c.base ? { base } : {}),
              },
              { onSuccess: () => setEditing(false) },
            )
          }
          className="rounded-full bg-carbon px-4 py-2 text-hueso disabled:opacity-40"
        >
          Guardar
        </button>
        <button onClick={() => setEditing(false)} className="rounded-full bg-arena px-4 py-2">
          Cancelar
        </button>
        {confirmDelete ? (
          <button
            onClick={() => del.mutate(c.id)}
            className="ml-auto rounded-full bg-terracota px-4 py-2 text-hueso"
          >
            Sí, borrarla
          </button>
        ) : (
          <button
            onClick={() => setConfirmDelete(true)}
            className="ml-auto text-xs text-terracota underline"
          >
            Borrar
          </button>
        )}
      </div>
      {confirmDelete && (
        <p className="mt-2 text-xs opacity-70">
          Las prendas no se borran: quedan en {CATEGORY_LABELS[c.base].toLowerCase()}.
        </p>
      )}
    </li>
  );
}

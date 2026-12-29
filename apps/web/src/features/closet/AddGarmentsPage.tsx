import { useCategories } from "./categories.ts";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CATEGORY_LABELS,
  CATEGORY_PREFIX,
  GARMENT_CATEGORIES,
  MAX_GARMENT_PHOTOS,
  MAX_UPLOADS_PER_REQUEST,
  type GarmentCategory,
} from "@pv/shared";
import { uploadPhotos } from "../../lib/uploads.ts";
import { GARMENTS_KEY, createGarments } from "./garments.ts";

type ItemStatus = "pending" | "uploading" | "creating" | "done" | "error";

interface Item {
  id: string;
  file: File;
  preview: string;
  status: ItemStatus;
  /** Nombre o descripción opcional ("camisa de la boda"). */
  name: string;
  /** Fotos extra de la misma prenda (espalda, detalle): hasta MAX_GARMENT_PHOTOS − 1. */
  extras: { file: File; preview: string }[];
  /** Se conserva al fallar el alta: el reintento no vuelve a subir la foto. */
  storagePath?: string;
  extraPaths?: string[];
  code?: string;
  error?: string;
}

const STATUS_TEXT: Record<ItemStatus, string> = {
  pending: "Lista",
  uploading: "Subiendo…",
  creating: "Guardando…",
  done: "",
  error: "Error",
};

export function AddGarmentsPage() {
  const [params] = useSearchParams();
  const initial = params.get("category");
  const [category, setCategory] = useState<GarmentCategory>(
    GARMENT_CATEGORIES.includes(initial as GarmentCategory) ? (initial as GarmentCategory) : "TOP",
  );
  // Categoría propia ("Buzos tejidos"): manda su tipo base.
  const [customId, setCustomId] = useState<string | null>(params.get("k"));
  const cats = useCategories();
  const custom = cats.data?.find((c) => c.id === customId);
  const [items, setItems] = useState<Item[]>([]);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  // Libera las vistas previas al salir de la pantalla.
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(
    () => () =>
      itemsRef.current.forEach((i) =>
        [i.preview, ...i.extras.map((x) => x.preview)].forEach(URL.revokeObjectURL),
      ),
    [],
  );

  const patch = (ids: Set<string>, fn: (i: Item) => Partial<Item>) =>
    setItems((prev) => prev.map((i) => (ids.has(i.id) ? { ...i, ...fn(i) } : i)));

  function addFiles(list: FileList | null) {
    if (!list) return;
    const files = [...list].filter((f) => f.type.startsWith("image/"));
    setNotice(undefined);
    const next = files.map((file): Item => ({
      id: crypto.randomUUID(),
      file,
      preview: URL.createObjectURL(file),
      status: "pending",
      name: "",
      extras: [],
    }));
    setItems((prev) => [...prev, ...next]);
  }

  function remove(id: string) {
    setItems((prev) => {
      const it = prev.find((i) => i.id === id);
      if (it) [it.preview, ...it.extras.map((x) => x.preview)].forEach(URL.revokeObjectURL);
      return prev.filter((i) => i.id !== id);
    });
  }

  // Fotos extra (espalda, detalle) de una prenda del lote.
  const extraRef = useRef<HTMLInputElement>(null);
  const [extraFor, setExtraFor] = useState<string>();
  function addExtras(list: FileList | null) {
    if (!list || !extraFor) return;
    const files = [...list].filter((f) => f.type.startsWith("image/"));
    setItems((prev) =>
      prev.map((i) =>
        i.id === extraFor
          ? {
              ...i,
              extras: [
                ...i.extras,
                ...files.map((file) => ({ file, preview: URL.createObjectURL(file) })),
              ].slice(0, MAX_GARMENT_PHOTOS - 1),
            }
          : i,
      ),
    );
  }
  function removeExtra(id: string, k: number) {
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        URL.revokeObjectURL(i.extras[k]!.preview);
        return { ...i, extras: i.extras.filter((_, j) => j !== k) };
      }),
    );
  }

  async function submit() {
    const todo = items.filter((i) => i.status === "pending" || i.status === "error");
    if (todo.length === 0) return;
    setBusy(true);
    setNotice(undefined);

    // 1. Subir las que aún no tienen foto en Storage (la principal y sus extra juntas).
    const paths = new Map(
      todo.flatMap((i) => (i.storagePath ? [[i.id, i.storagePath] as const] : [])),
    );
    const extraPaths = new Map(todo.map((i) => [i.id, i.extraPaths ?? []]));
    const toUpload = todo.filter((i) => !i.storagePath);
    if (toUpload.length > 0) {
      patch(new Set(toUpload.map((i) => i.id)), () => ({ status: "uploading", error: undefined }));
      const owners = toUpload.flatMap((i) => [i, ...i.extras.map(() => i)]);
      const uploaded = await uploadPhotos(
        "garments",
        toUpload.flatMap((i) => [i.file, ...i.extras.map((x) => x.file)]),
        { thumbnails: true },
      );
      for (const it of toUpload) {
        const mine = uploaded.filter((_, k) => owners[k] === it);
        if (mine.every((r) => r.ok)) {
          const [main, ...rest] = mine.map((r) => (r.ok ? r.storagePath : ""));
          paths.set(it.id, main!);
          extraPaths.set(it.id, rest);
        } else
          patch(new Set([it.id]), () => ({
            status: "error",
            error:
              mine.length > 1 ? "No se pudo subir una de las fotos" : "No se pudo subir la foto",
          }));
      }
    }

    // 2. Crear las prendas de las fotos que sí subieron.
    const toCreate = todo.filter((i) => paths.has(i.id));
    if (toCreate.length > 0) {
      patch(new Set(toCreate.map((i) => i.id)), (i) => ({
        status: "creating",
        storagePath: paths.get(i.id),
        extraPaths: extraPaths.get(i.id),
        error: undefined,
      }));
      // La API acepta hasta MAX_UPLOADS_PER_REQUEST por llamada: se guarda en grupos.
      for (let start = 0; start < toCreate.length; start += MAX_UPLOADS_PER_REQUEST) {
        const group = toCreate.slice(start, start + MAX_UPLOADS_PER_REQUEST);
        try {
          const { results } = await createGarments(
            group.map((i) => ({
              photoPath: paths.get(i.id)!,
              category: custom?.base ?? category,
              ...(custom ? { customCategoryId: custom.id } : {}),
              ...(i.name.trim() ? { name: i.name.trim() } : {}),
              ...(extraPaths.get(i.id)?.length ? { extraPhotoPaths: extraPaths.get(i.id) } : {}),
            })),
          );
          results.forEach((r, k) => {
            const id = new Set([group[k]!.id]);
            if (r.ok) patch(id, () => ({ status: "done", code: r.garment.code ?? undefined }));
            else patch(id, () => ({ status: "error", error: r.error.message }));
          });
        } catch {
          patch(new Set(group.map((i) => i.id)), () => ({
            status: "error",
            error: "Sin conexión al guardar",
          }));
        }
      }
      await queryClient.invalidateQueries({ queryKey: GARMENTS_KEY });
    }
    setBusy(false);
  }

  const pending = items.filter((i) => i.status === "pending").length;
  const failed = items.filter((i) => i.status === "error").length;
  const done = items.filter((i) => i.status === "done");
  const locked =
    busy ||
    items.some((i) => i.status !== "pending" && i.status !== "done" && i.status !== "error");

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Agregar prendas</h1>
      <p className="mt-1 text-sm opacity-60">
        Todas las fotos que quieras, de la misma categoría: cada foto es una prenda. Si quieres,
        ponle un nombre y agrégale fotos de la espalda o de un detalle (hasta {MAX_GARMENT_PHOTOS}{" "}
        por prenda) para que la IA lo tenga en cuenta.
      </p>

      <fieldset className="mt-5" disabled={locked}>
        <legend className="text-xs font-semibold tracking-wide uppercase opacity-60">
          Categoría
        </legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {GARMENT_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setCategory(cat);
                setCustomId(null);
              }}
              className={`rounded-full px-3.5 py-1.5 text-sm ${
                cat === category && !custom ? "bg-carbon text-hueso" : "bg-arena"
              }`}
            >
              <span className="font-semibold">{CATEGORY_PREFIX[cat]}</span> {CATEGORY_LABELS[cat]}
            </button>
          ))}
          {cats.data?.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setCategory(c.base);
                setCustomId(c.id);
              }}
              className={`rounded-full px-3.5 py-1.5 text-sm ${
                c.id === customId ? "bg-carbon text-hueso" : "bg-arena"
              }`}
            >
              <span className="font-semibold">{CATEGORY_PREFIX[c.base]}</span> {c.name}
            </button>
          ))}
          <Link to="/closet/categories" className="rounded-full px-3.5 py-1.5 text-sm underline">
            + Nueva
          </Link>
        </div>
      </fieldset>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          disabled={locked}
          onClick={() => cameraRef.current?.click()}
          className="rounded-2xl bg-arena py-4 text-sm font-medium disabled:opacity-50"
        >
          Tomar foto
        </button>
        <button
          type="button"
          disabled={locked}
          onClick={() => galleryRef.current?.click()}
          className="rounded-2xl bg-arena py-4 text-sm font-medium disabled:opacity-50"
        >
          Elegir de la galería
        </button>
      </div>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <input
        ref={extraRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addExtras(e.target.files);
          e.target.value = "";
        }}
      />

      {notice && <p className="mt-3 text-sm text-terracota">{notice}</p>}

      {items.length > 0 && (
        <ul className="mt-5 grid grid-cols-3 gap-2">
          {items.map((it) => (
            <li key={it.id} className="overflow-hidden rounded-xl bg-arena">
              <div className="relative">
                <img src={it.preview} alt="" className="aspect-[3/4] w-full object-cover" />
                <div
                  className={`absolute inset-x-0 bottom-0 px-2 py-1 text-xs ${
                    it.status === "done"
                      ? "bg-oliva text-hueso"
                      : it.status === "error"
                        ? "bg-terracota text-hueso"
                        : "bg-carbon/60 text-hueso"
                  }`}
                >
                  {it.status === "done" ? (
                    <span className="font-semibold">{it.code ?? "Guardada ✓"}</span>
                  ) : (
                    STATUS_TEXT[it.status]
                  )}
                  {it.error && <span className="block leading-tight opacity-90">{it.error}</span>}
                </div>
                {(it.status === "pending" || (it.status === "error" && !it.storagePath)) &&
                  !locked && (
                    <button
                      type="button"
                      onClick={() => remove(it.id)}
                      aria-label="Quitar"
                      className="absolute top-1 right-1 grid h-6 w-6 place-items-center rounded-full bg-carbon/70 text-xs text-hueso"
                    >
                      ✕
                    </button>
                  )}
              </div>
              {it.status === "done" ? (
                it.name.trim() && (
                  <p className="truncate px-2 py-1.5 text-[11px] opacity-70">{it.name.trim()}</p>
                )
              ) : (
                <input
                  value={it.name}
                  disabled={locked}
                  onChange={(e) => {
                    const name = e.target.value;
                    patch(new Set([it.id]), () => ({ name }));
                  }}
                  maxLength={60}
                  placeholder="Nombre (opcional)"
                  aria-label="Nombre de la prenda (opcional)"
                  className="w-full bg-transparent px-2 py-1.5 text-[11px] placeholder:opacity-50 focus:bg-hueso focus:outline-none"
                />
              )}
              {(it.extras.length > 0 || (it.status === "pending" && !locked)) && (
                <div className="flex flex-wrap items-center gap-1 px-1.5 pb-1.5">
                  {it.extras.map((x, k) => (
                    <span key={x.preview} className="relative h-9 w-7 overflow-hidden rounded">
                      <img src={x.preview} alt="" className="h-full w-full object-cover" />
                      {it.status === "pending" && !locked && (
                        <button
                          type="button"
                          onClick={() => removeExtra(it.id, k)}
                          aria-label="Quitar foto extra"
                          className="absolute inset-0 grid place-items-center bg-carbon/40 text-[10px] text-hueso"
                        >
                          ✕
                        </button>
                      )}
                    </span>
                  ))}
                  {it.status === "pending" &&
                    !locked &&
                    it.extras.length < MAX_GARMENT_PHOTOS - 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setExtraFor(it.id);
                          extraRef.current?.click();
                        }}
                        className="h-9 rounded border border-dashed border-carbon/30 px-1.5 text-[10px] leading-tight"
                      >
                        + espalda / detalle
                      </button>
                    )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {done.length > 0 && !locked && pending === 0 && failed === 0 && (
        <p className="mt-4 text-sm">
          {done.length === 1 ? "Prenda guardada" : `${done.length} prendas guardadas`}.{" "}
          {done.some((d) => d.code) && (
            <span className="font-semibold">
              {done.flatMap((d) => (d.code ? [d.code] : [])).join(", ")}.{" "}
            </span>
          )}
          {done.some((d) => !d.code) &&
            "La IA revisa cada una y le asigna su código en unos segundos. "}
          <Link
            to={custom ? `/closet/k/${custom.id}` : `/closet/c/${category}`}
            className="underline"
          >
            Ver
          </Link>
        </p>
      )}

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        <button
          type="button"
          disabled={locked || pending + failed === 0}
          onClick={submit}
          className="w-full rounded-full bg-carbon py-3.5 text-sm font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {busy
            ? "Guardando…"
            : failed > 0 && pending === 0
              ? `Reintentar ${failed}`
              : `Guardar ${pending + failed || ""} en ${(custom?.name ?? CATEGORY_LABELS[category]).toLowerCase()}`}
        </button>
      </div>
    </main>
  );
}

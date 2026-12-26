import { useRef } from "react";
import { MAX_GARMENT_PHOTOS } from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import { useGarmentPhotos, type GarmentDetail } from "./garments.ts";

/**
 * Fotos de la prenda (pedido del 2026-12-26): la principal y hasta 3 más (espalda, detalle).
 * `viewing`: 0 = principal; 1.. = extra. Tocar una la muestra arriba; con una extra a la vista
 * se puede volver principal o quitar. La IA vuelve a etiquetar mirando todas.
 */
export function PhotoStrip({
  g,
  viewing,
  onView,
}: {
  g: GarmentDetail;
  viewing: number;
  onView: (i: number) => void;
}) {
  const photos = useGarmentPhotos(g.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const total = 1 + g.extraPhotos.length;
  const extra = viewing > 0 ? g.extraPhotos[viewing - 1] : undefined;
  const busy = photos.isPending;
  const tile = "h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-arena";

  return (
    <div className="px-5 pt-3">
      <div className="flex items-center gap-2 overflow-x-auto">
        {[g.thumbUrl ?? g.photoUrl, ...g.extraPhotos.map((p) => p.thumbUrl)].map((src, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onView(i)}
            aria-label={i === 0 ? "Foto principal" : `Foto ${i + 1}`}
            className={`${tile} ${viewing === i ? "ring-2 ring-carbon" : "opacity-80"}`}
          >
            {src && (
              <img
                crossOrigin="anonymous"
                src={src}
                alt=""
                className="h-full w-full object-cover"
              />
            )}
          </button>
        ))}
        {total < MAX_GARMENT_PHOTOS && (
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className={`${tile} grid place-items-center border border-dashed border-carbon/30 text-[10px] leading-tight disabled:opacity-50`}
          >
            {busy && photos.variables?.action === "add" ? "…" : "+ Foto"}
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file)
              photos.mutate(
                { action: "add", file },
                { onSuccess: (d) => onView(d.extraPhotos.length) },
              );
          }}
        />
      </div>
      {total === 1 && (
        <p className="mt-1.5 text-xs opacity-60">
          ¿Tiene algo distinto atrás o un detalle? Agrega hasta {MAX_GARMENT_PHOTOS - 1} fotos más y
          la IA lo tiene en cuenta.
        </p>
      )}
      {extra && (
        <div className="mt-2 flex gap-4 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              photos.mutate(
                { action: "main", photoPath: extra.path },
                { onSuccess: () => onView(0) },
              )
            }
            className="underline disabled:opacity-50"
          >
            Usar como principal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              photos.mutate(
                { action: "remove", photoPath: extra.path },
                { onSuccess: () => onView(0) },
              )
            }
            className="text-terracota underline disabled:opacity-50"
          >
            Quitar esta foto
          </button>
        </div>
      )}
      {busy && photos.variables?.action !== "add" && (
        <p className="mt-1 text-xs opacity-60">Guardando…</p>
      )}
      {photos.error && (
        <p className="mt-1 text-xs text-terracota">
          {photos.error instanceof ApiError
            ? photos.error.message
            : "No se pudo. Intenta de nuevo."}
        </p>
      )}
    </div>
  );
}

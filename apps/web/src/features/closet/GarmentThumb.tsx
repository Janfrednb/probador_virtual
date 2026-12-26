import type { ReactNode } from "react";
import { Link } from "react-router";
import { STATUS_LABELS } from "@pv/shared";
import type { Garment } from "./garments.ts";

/**
 * Tarjeta de la grilla: miniatura (o la foto si no hay), código, nombre y estado si no es activa.
 * Con `select` la tarjeta se marca/desmarca en vez de abrir el detalle (borrar varias).
 */
export function GarmentThumb({
  g,
  select,
}: {
  g: Garment;
  select?: { selected: boolean; onToggle: () => void };
}) {
  const src = g.thumbUrl ?? g.photoUrl;
  const body: ReactNode = (
    <>
      <div className="relative aspect-[3/4]">
        {src && (
          <img
            crossOrigin="anonymous"
            src={src}
            alt={g.code ?? ""}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        )}
        {g.extraPhotoPaths?.length > 0 && (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-carbon/70 px-1.5 py-0.5 text-[10px] text-hueso">
            {1 + g.extraPhotoPaths.length} fotos
          </span>
        )}
        {select && (
          <span
            aria-hidden
            className={`absolute top-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-full border-2 text-xs ${
              select.selected
                ? "border-terracota bg-terracota text-hueso"
                : "border-hueso bg-carbon/30 text-transparent"
            }`}
          >
            ✓
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-1 px-2 pt-1.5">
        <span className="text-sm font-semibold">
          {g.code ?? (
            <span className="text-xs font-normal opacity-60">
              {g.tagStatus === "READY" ? "Confirmar" : "Revisando…"}
            </span>
          )}
        </span>
        {g.status !== "ACTIVE" && g.status !== "DRAFT" && (
          <span className="truncate text-[10px] opacity-60">{STATUS_LABELS[g.status]}</span>
        )}
      </div>
      <p className="truncate px-2 pb-1.5 text-left text-[11px] leading-tight opacity-70">
        {g.name ?? "\u00a0"}
      </p>
    </>
  );
  const cls = "block w-full overflow-hidden rounded-xl bg-arena active:scale-[0.97]";
  return select ? (
    <button
      type="button"
      onClick={select.onToggle}
      aria-pressed={select.selected}
      className={`${cls} ${select.selected ? "ring-2 ring-terracota" : ""}`}
    >
      {body}
    </button>
  ) : (
    <Link to={`/closet/g/${g.id}`} className={cls}>
      {body}
    </Link>
  );
}

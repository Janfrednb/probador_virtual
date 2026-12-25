import { Link } from "react-router";
import { STATUS_LABELS } from "@pv/shared";
import type { Garment } from "./garments.ts";

/** Tarjeta de la grilla: miniatura (o la foto si no hay), código y estado si no es activa. */
export function GarmentThumb({ g }: { g: Garment }) {
  const src = g.thumbUrl ?? g.photoUrl;
  return (
    <Link
      to={`/closet/g/${g.id}`}
      className="block overflow-hidden rounded-xl bg-arena active:scale-[0.97]"
    >
      <div className="aspect-[3/4]">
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
      </div>
      <div className="flex items-baseline justify-between gap-1 px-2 py-1.5">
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
    </Link>
  );
}

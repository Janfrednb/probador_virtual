import { Link } from "react-router";
import { CATEGORY_LABELS, GARMENT_CATEGORIES, type GarmentCategory } from "@pv/shared";
import { useConfirmGarments, useReview, type ReviewItem } from "./garments.ts";

/**
 * Prendas por confirmar (2.5): la IA cree que la categoría elegida no cuadra o no está segura.
 * Un toque confirma y la prenda recibe su código.
 */
export function ReviewPage() {
  const review = useReview();
  const confirm = useConfirmGarments();
  const items = review.data ?? [];
  // En bloque solo las que la IA ve con mucha seguridad y con buena foto; las dudosas, una a una
  // (así una chaqueta doblada no termina en pantalones por un toque).
  const withSuggestion = items.filter(
    (g) =>
      g.suggestedCategory &&
      g.suggestedCategory !== g.category &&
      (g.confidence ?? 0) >= 0.85 &&
      g.photoProblems.length === 0,
  );

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Por confirmar</h1>
      <p className="mt-1 text-sm opacity-60">
        La IA cree que estas prendas están en otra categoría. Confirma y reciben su código.
      </p>

      {review.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : items.length === 0 ? (
        <p className="mt-6 rounded-2xl bg-arena p-4 text-sm">
          Nada por confirmar.{" "}
          <Link to="/closet" className="underline">
            Volver al clóset
          </Link>
        </p>
      ) : (
        <>
          {withSuggestion.length > 1 && (
            <button
              disabled={confirm.isPending}
              onClick={() =>
                confirm.mutate(
                  withSuggestion.map((g) => ({ id: g.id, category: g.suggestedCategory! })),
                )
              }
              className="mt-5 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-50"
            >
              Aceptar las {withSuggestion.length} en que la IA está segura
            </button>
          )}
          <ul className="mt-5 space-y-4">
            {items.map((g) => (
              <li key={g.id}>
                <ReviewCard g={g} />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

const PROBLEM_TEXT: Record<string, string> = {
  no_es_prenda: "no parece una prenda",
  varias_prendas: "hay varias prendas en la foto",
  oscura: "la foto está oscura",
  borrosa: "la foto está borrosa",
  recortada: "la prenda sale recortada",
};

/** Tarjeta de una prenda por confirmar. También la usa el detalle de la prenda. */
export function ReviewCard({ g }: { g: ReviewItem }) {
  const confirm = useConfirmGarments();
  const chosen = g.category;
  const suggested = g.suggestedCategory;
  const differs = !!suggested && suggested !== chosen;
  const src = g.thumbUrl ?? g.photoUrl;
  const send = (category: GarmentCategory) => confirm.mutate([{ id: g.id, category }]);

  return (
    <div className="overflow-hidden rounded-2xl bg-arena">
      <div className="flex gap-3 p-3">
        <div className="aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-xl bg-hueso">
          {src && (
            <img crossOrigin="anonymous" src={src} alt="" className="h-full w-full object-cover" />
          )}
        </div>
        <div className="min-w-0 text-sm">
          {g.subcategory && <p className="font-medium">{g.subcategory}</p>}
          <p className="mt-1 opacity-80">
            La guardaste en <strong>{chosen ? CATEGORY_LABELS[chosen] : "ninguna"}</strong>
            {differs ? (
              <>
                , pero la IA cree que es <strong>{CATEGORY_LABELS[suggested]}</strong>.
              </>
            ) : (
              ", pero la IA no está segura."
            )}
          </p>
          {g.photoProblems.length > 0 && (
            <p className="mt-1 text-xs text-terracota">
              Ojo: {g.photoProblems.map((p) => PROBLEM_TEXT[p] ?? p).join(", ")}.
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        {differs && (
          <button
            disabled={confirm.isPending}
            onClick={() => send(suggested)}
            className="rounded-full bg-carbon px-4 py-2 text-sm font-medium text-hueso disabled:opacity-50"
          >
            Es {CATEGORY_LABELS[suggested].toLowerCase()}
          </button>
        )}
        {chosen && (
          <button
            disabled={confirm.isPending}
            onClick={() => send(chosen)}
            className={`rounded-full px-4 py-2 text-sm disabled:opacity-50 ${
              differs ? "bg-hueso" : "bg-carbon font-medium text-hueso"
            }`}
          >
            {differs ? `Dejar en ${CATEGORY_LABELS[chosen].toLowerCase()}` : "Está bien así"}
          </button>
        )}
        <select
          aria-label="Otra categoría"
          disabled={confirm.isPending}
          value=""
          onChange={(e) => e.target.value && send(e.target.value as GarmentCategory)}
          className="rounded-full bg-hueso px-3 py-2 text-sm"
        >
          <option value="">Otra…</option>
          {GARMENT_CATEGORIES.filter((c) => c !== chosen && c !== suggested).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      {confirm.isError && (
        <p className="px-3 pb-3 text-xs text-terracota">No se pudo confirmar. Intenta de nuevo.</p>
      )}
    </div>
  );
}

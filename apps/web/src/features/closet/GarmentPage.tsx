import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  ARCHIVED_STATUSES,
  CATEGORY_LABELS,
  GARMENT_CATEGORIES,
  type GarmentCategory,
  FIT_LABELS,
  GARMENT_FITS,
  SETTABLE_STATUSES,
  STATUS_HINTS,
  STATUS_LABELS,
  type GarmentFit,
  type GarmentStatus,
} from "@pv/shared";
import {
  useDeleteGarments,
  useGarment,
  useSetGarmentStatus,
  useReview,
  useUpdateGarment,
  type GarmentDetail,
  type GarmentPatch,
} from "./garments.ts";
import { ReviewCard } from "./ReviewPage.tsx";
import { CutoutControls } from "../cutout/CutoutControls.tsx";
import { PhotoStrip } from "./PhotoStrip.tsx";
import { categoryName, useCategories } from "./categories.ts";
import { AnalysisBlock } from "../rotation/RotationPage.tsx";
import { useAnalyze } from "../rotation/rotation.ts";

const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

export function GarmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const garment = useGarment(id);
  const review = useReview();
  const toConfirm = review.data?.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  // 0 = foto principal; 1.. = fotos extra (espalda, detalle).
  const [viewing, setViewing] = useState(0);
  const g = garment.data;
  const cats = useCategories();

  return (
    <main className="mx-auto max-w-md pb-16">
      <div className="relative bg-arena">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/closet"))}
          className="absolute top-4 left-4 z-10 rounded-full bg-hueso/85 px-3 py-1.5 text-sm"
        >
          ← Volver
        </button>
        <div className="aspect-[3/4]">
          {viewing > 0 && g?.extraPhotos?.[viewing - 1] ? (
            <img
              key={viewing}
              crossOrigin="anonymous"
              src={g.extraPhotos[viewing - 1]!.url ?? g.extraPhotos[viewing - 1]!.thumbUrl ?? ""}
              alt={`${g.code ?? ""} foto ${viewing + 1}`}
              className="h-full w-full object-cover"
            />
          ) : g?.cutoutUrl && !showOriginal ? (
            <img
              crossOrigin="anonymous"
              src={g.cutoutUrl}
              alt={g.code ?? ""}
              className="h-full w-full object-contain p-6"
            />
          ) : (
            (g?.photoUrl ?? g?.thumbUrl) && (
              <img
                crossOrigin="anonymous"
                src={g.photoUrl ?? g.thumbUrl!}
                alt={g.code ?? ""}
                className="h-full w-full object-cover"
              />
            )
          )}
        </div>
        {g?.cutoutUrl && viewing === 0 && (
          <button
            onClick={() => setShowOriginal((v) => !v)}
            className="absolute right-4 bottom-4 rounded-full bg-hueso/85 px-3 py-1.5 text-xs"
          >
            {showOriginal ? "Ver sin fondo" : "Ver foto original"}
          </button>
        )}
      </div>

      {g && !garment.isPlaceholderData && (
        <PhotoStrip g={g} viewing={viewing} onView={setViewing} />
      )}

      <div className="px-5">
        {garment.isError ? (
          <p className="mt-6 text-sm text-terracota">No se encontró la prenda.</p>
        ) : !g ? (
          <p className="mt-6 text-sm opacity-60">Cargando…</p>
        ) : (
          <>
            <header className="mt-5 flex items-start justify-between gap-3">
              <div>
                <h1 className="text-3xl font-semibold tracking-tight">
                  {g.code ?? <span className="text-xl opacity-60">Sin código aún</span>}
                </h1>
                {g.name && <p className="mt-0.5 text-base font-medium">{g.name}</p>}
                <p className="text-sm opacity-60">
                  {categoryName(cats.data, g)}
                  {g.subcategory ? ` · ${g.subcategory}` : ""}
                </p>
              </div>
              <span className="mt-1 rounded-full bg-arena px-3 py-1 text-xs">
                {STATUS_LABELS[g.status]}
              </span>
            </header>

            {isArchived(g.status) && (
              <p className="mt-4 rounded-xl bg-arena p-3 text-sm">
                {g.status === "SOLD" ? "Vendida" : "Regalada"}
                {g.statusChangedAt ? ` el ${fmtDate(g.statusChangedAt)}` : ""}. Ya no está en tu
                inventario activo, pero se conserva con su código {g.code} para tu historial.
              </p>
            )}

            {toConfirm && (
              <div className="mt-4">
                <ReviewCard g={toConfirm} />
              </div>
            )}

            {editing ? (
              <EditForm g={g} onDone={() => setEditing(false)} />
            ) : (
              <>
                {(g.tagStatus === "PENDING" || g.tagStatus === "PROCESSING") && (
                  <p className="mt-4 rounded-xl bg-oliva/15 p-3 text-sm">
                    {g.tagStatus === "PROCESSING"
                      ? "La IA está etiquetando esta prenda…"
                      : "Todavía sin etiquetar. Desde Mi clóset puedes pedir que la IA la etiquete."}
                  </p>
                )}
                {g.tagStatus === "ERROR" && (
                  <p className="mt-4 rounded-xl bg-terracota/15 p-3 text-sm">
                    No se pudo etiquetar con IA. Puedes reintentar desde Mi clóset o llenar los
                    datos a mano.
                  </p>
                )}
                <dl className="mt-5 divide-y divide-arena rounded-2xl bg-white/50 text-sm">
                  <Row label="Color" value={g.primaryColor} swatch={g.colorHex} />
                  <Row label="Fit" value={g.fit ? FIT_LABELS[g.fit] : null} />
                  <Row label="Estampado" value={g.pattern} />
                  <Row label="Detalles" value={g.designDetails} />
                  <Row label="Tela" value={g.fabric} />
                  <Row label="Formalidad" value={g.formality ? `${g.formality} de 5` : null} />
                  <Row
                    label="Temporada"
                    value={g.seasons.length > 0 ? g.seasons.join(", ") : null}
                  />
                  <Row label="Marca" value={g.brand} />
                  <Row label="Talla" value={g.size} />
                  <Row label="Precio" value={g.priceCop != null ? cop.format(g.priceCop) : null} />
                  <Row
                    label="Comprada"
                    value={
                      g.purchasedAt
                        ? new Date(g.purchasedAt).toLocaleDateString("es-CO", {
                            timeZone: "UTC",
                            dateStyle: "medium",
                          })
                        : null
                    }
                  />
                  <Row
                    label="Usos"
                    value={[
                      g.wearCount > 0 && g.priceCop
                        ? `${g.wearCount} · ${cop.format(g.priceCop / g.wearCount)} por uso`
                        : String(g.wearCount),
                      g.lastWornAt &&
                        `última el ${new Date(g.lastWornAt).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" })}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </dl>
                {g.usageNotes && (
                  <p className="mt-4 text-sm">
                    <span className="font-medium">Cómo usarla: </span>
                    {g.usageNotes}
                  </p>
                )}
                {g.notes && <p className="mt-4 text-sm whitespace-pre-line">{g.notes}</p>}
                {!garment.isPlaceholderData && g.code && !isArchived(g.status) && (
                  <CategoryPicker g={g} />
                )}
                {!garment.isPlaceholderData && g.code && g.status !== "DRAFT" && (
                  <GarmentAnalysis g={g} />
                )}
                {!garment.isPlaceholderData && g.status !== "DRAFT" && <StatusPicker g={g} />}
                <button
                  onClick={() => setEditing(true)}
                  disabled={garment.isPlaceholderData}
                  className="mt-5 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
                >
                  Editar datos
                </button>
                {!garment.isPlaceholderData && <CutoutControls g={g} />}
                {g.photoUrl && (
                  <a
                    href={g.photoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 block text-center text-sm underline opacity-60"
                  >
                    Ver foto completa
                  </a>
                )}
                {!garment.isPlaceholderData && <DeleteGarment g={g} />}
              </>
            )}
          </>
        )}
        <p className="mt-6 text-center">
          <Link to="/closet" className="text-sm opacity-60">
            Mi clóset
          </Link>
        </p>
      </div>
    </main>
  );
}

const isArchived = (s: GarmentStatus) =>
  (ARCHIVED_STATUSES as readonly GarmentStatus[]).includes(s);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("es-CO", { dateStyle: "medium" });

/** Estado de la prenda (1.13). Vendida/regalada piden confirmar porque la sacan del inventario. */
function StatusPicker({ g }: { g: GarmentDetail }) {
  const setStatus = useSetGarmentStatus(g.id);
  const [pending, setPending] = useState<(typeof SETTABLE_STATUSES)[number]>();

  const choose = (s: (typeof SETTABLE_STATUSES)[number]) => {
    if (s === g.status) return;
    if (isArchived(s)) setPending(s);
    else setStatus.mutate(s);
  };

  return (
    <section className="mt-6">
      <h2 className="text-xs font-semibold tracking-wide uppercase opacity-60">Estado</h2>
      {g.statusChangedAt && g.status !== "ACTIVE" && !isArchived(g.status) && (
        <p className="mt-0.5 text-xs opacity-50">
          {STATUS_LABELS[g.status]} desde el {fmtDate(g.statusChangedAt)}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {SETTABLE_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === g.status}
            disabled={setStatus.isPending}
            onClick={() => choose(s)}
            className={`rounded-full px-3 py-1.5 text-sm disabled:opacity-50 ${
              s === g.status
                ? "bg-carbon text-hueso"
                : isArchived(s)
                  ? "border border-arena"
                  : "bg-arena"
            }`}
          >
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs opacity-60">
        {STATUS_HINTS[(pending ?? g.status) as (typeof SETTABLE_STATUSES)[number]]}
      </p>
      {pending && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-arena p-3 text-sm">
          <span>
            ¿Marcar {g.code} como {STATUS_LABELS[pending].toLowerCase()}? Saldrá del inventario.
          </span>
          <span className="flex shrink-0 gap-3">
            <button className="underline" onClick={() => setPending(undefined)}>
              No
            </button>
            <button
              className="font-semibold underline"
              onClick={() => setStatus.mutate(pending, { onSuccess: () => setPending(undefined) })}
            >
              Sí
            </button>
          </span>
        </div>
      )}
      {setStatus.isError && (
        <p className="mt-2 text-sm text-terracota">{setStatus.error.message}</p>
      )}
    </section>
  );
}

function Row({
  label,
  value,
  swatch,
}: {
  label: string;
  value: string | null;
  /** Hex del color (lo calcula la IA): muestra una muestra al lado del nombre. */
  swatch?: string | null;
}) {
  return (
    <div className="flex justify-between gap-4 px-4 py-2.5">
      <dt className="opacity-60">{label}</dt>
      <dd className={`flex items-center gap-2 text-right ${value ? "" : "opacity-30"}`}>
        {value && swatch && (
          <span
            aria-hidden
            className="inline-block h-3.5 w-3.5 rounded-full border border-carbon/15"
            style={{ backgroundColor: swatch }}
          />
        )}
        {value ?? "—"}
      </dd>
    </div>
  );
}

function EditForm({ g, onDone }: { g: GarmentDetail; onDone: () => void }) {
  const update = useUpdateGarment(g.id);
  const [f, setF] = useState({
    name: g.name ?? "",
    primaryColor: g.primaryColor ?? "",
    fit: g.fit ?? "",
    subcategory: g.subcategory ?? "",
    brand: g.brand ?? "",
    size: g.size ?? "",
    priceCop: g.priceCop != null ? String(g.priceCop) : "",
    purchasedAt: g.purchasedAt?.slice(0, 10) ?? "",
    notes: g.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const price = f.priceCop.replace(/\D/g, "");
    const patch: GarmentPatch = {
      name: f.name,
      primaryColor: f.primaryColor,
      fit: (f.fit || null) as GarmentFit | null,
      subcategory: f.subcategory,
      brand: f.brand,
      size: f.size,
      priceCop: price ? Number(price) : null,
      purchasedAt: f.purchasedAt || null,
      notes: f.notes,
    };
    // Solo se envía lo que cambió: así no se marcan como corregidas etiquetas que no se tocaron.
    const before: GarmentPatch = {
      name: g.name ?? "",
      primaryColor: g.primaryColor ?? "",
      fit: g.fit,
      subcategory: g.subcategory ?? "",
      brand: g.brand ?? "",
      size: g.size ?? "",
      priceCop: g.priceCop,
      purchasedAt: g.purchasedAt?.slice(0, 10) ?? null,
      notes: g.notes ?? "",
    };
    const changed = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => v !== before[k as keyof GarmentPatch]),
    ) as GarmentPatch;
    if (Object.keys(changed).length > 0) await update.mutateAsync(changed);
    onDone();
  }

  const input =
    "w-full rounded-xl bg-arena px-3 py-2.5 text-sm focus:ring-2 focus:ring-camel focus:outline-none";
  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <Field label="Nombre o descripción">
        <input
          className={input}
          value={f.name}
          onChange={set("name")}
          placeholder="La camisa de la boda"
          maxLength={60}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Color">
          <input
            className={input}
            value={f.primaryColor}
            onChange={set("primaryColor")}
            placeholder="beige"
            maxLength={40}
          />
        </Field>
        <Field label="Fit">
          <select className={input} value={f.fit} onChange={set("fit")}>
            <option value="">—</option>
            {GARMENT_FITS.map((v) => (
              <option key={v} value={v}>
                {FIT_LABELS[v]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo">
          <input
            className={input}
            value={f.subcategory}
            onChange={set("subcategory")}
            placeholder="camisa oxford"
            maxLength={60}
          />
        </Field>
        <Field label="Marca">
          <input className={input} value={f.brand} onChange={set("brand")} maxLength={60} />
        </Field>
        <Field label="Talla">
          <input className={input} value={f.size} onChange={set("size")} maxLength={20} />
        </Field>
        <Field label="Precio (COP)">
          <input
            className={input}
            value={f.priceCop}
            onChange={set("priceCop")}
            inputMode="numeric"
            placeholder="89000"
          />
        </Field>
        <Field label="Fecha de compra">
          <input
            className={input}
            type="date"
            value={f.purchasedAt}
            onChange={set("purchasedAt")}
          />
        </Field>
      </div>
      <Field label="Notas">
        <textarea
          className={`${input} min-h-20`}
          value={f.notes}
          onChange={set("notes")}
          maxLength={500}
        />
      </Field>
      {update.isError && <p className="text-sm text-terracota">{update.error.message}</p>}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <button type="button" onClick={onDone} className="rounded-full bg-arena py-3 text-sm">
          Cancelar
        </button>
        <button
          type="submit"
          disabled={update.isPending}
          className="rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
        >
          {update.isPending ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs opacity-60">{label}</span>
      {children}
    </label>
  );
}

/** Borrar para siempre (duplicadas, errores), con confirmación en la misma pantalla. */
function DeleteGarment({ g }: { g: GarmentDetail }) {
  const del = useDeleteGarments();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const back = g.category ? `/closet/c/${g.category}` : "/closet";
  if (!confirm)
    return (
      <button
        onClick={() => setConfirm(true)}
        className="mt-8 block w-full text-center text-sm text-terracota underline"
      >
        Borrar esta prenda
      </button>
    );
  return (
    <div className="mt-8 rounded-2xl bg-terracota/10 p-4 text-sm">
      <p className="font-medium">¿Borrar {g.code ?? "esta prenda"} para siempre?</p>
      <p className="mt-1 opacity-70">
        Se borran la foto y sus datos, y las pintas guardadas que la usan. Si la vendiste o la
        regalaste, mejor márcala así arriba: se conserva en tu historial.
      </p>
      {del.isError && <p className="mt-2 text-terracota">No se pudo borrar. Intenta de nuevo.</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          onClick={() => setConfirm(false)}
          disabled={del.isPending}
          className="rounded-full bg-arena py-2.5"
        >
          Cancelar
        </button>
        <button
          onClick={() => del.mutate([g.id], { onSuccess: () => navigate(back, { replace: true }) })}
          disabled={del.isPending}
          className="rounded-full bg-terracota py-2.5 font-medium text-hueso disabled:opacity-60"
        >
          {del.isPending ? "Borrando…" : "Sí, borrar"}
        </button>
      </div>
    </div>
  );
}

/** Fase 4: "¿por qué no la uso?" y, si está para vender, el anuncio para Marketplace. */
function GarmentAnalysis({ g }: { g: GarmentDetail }) {
  const analyze = useAnalyze();
  const [copied, setCopied] = useState(false);
  if (isArchived(g.status)) return null;
  const selling = g.status === "TO_SELL";
  return (
    <section className="mt-5 rounded-2xl bg-arena p-3">
      <h2 className="text-sm font-medium">{selling ? "Anuncio para Marketplace" : "Uso"}</h2>
      {selling && g.marketplaceText && (
        <>
          <p className="mt-1 text-xs whitespace-pre-line">{g.marketplaceText}</p>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(g.marketplaceText!).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="mt-2 rounded-full bg-carbon px-3 py-1.5 text-xs text-hueso"
          >
            {copied ? "Copiado ✓" : "Copiar anuncio"}
          </button>
        </>
      )}
      <AnalysisBlock
        status={g.analysisStatus}
        analysis={g.analysis}
        onAsk={() => analyze.mutate({ garmentId: g.id, sell: selling })}
        asking={analyze.isPending}
        error={analyze.error?.message}
      />
    </section>
  );
}

/**
 * Mover la prenda de categoría (p. ej. una chaqueta que quedó como pantalón). Si cambia el
 * tipo, recibe un código nuevo del nuevo tipo (P7 → Ch3).
 */
function CategoryPicker({ g }: { g: GarmentDetail }) {
  const cats = useCategories();
  const update = useUpdateGarment(g.id);
  const value = g.customCategoryId ? `k:${g.customCategoryId}` : `c:${g.category ?? ""}`;
  const change = (v: string) => {
    if (v === value) return;
    const [kind, id] = v.split(":") as ["k" | "c", string];
    update.mutate(
      kind === "k"
        ? { customCategoryId: id }
        : { customCategoryId: null, category: id as GarmentCategory },
    );
  };
  return (
    <section className="mt-5 rounded-2xl bg-arena p-3 text-sm">
      <label className="flex items-center justify-between gap-3">
        <span className="font-medium">Categoría</span>
        <select
          value={value}
          disabled={update.isPending}
          onChange={(e) => change(e.target.value)}
          className="min-w-0 flex-1 rounded-xl bg-hueso px-3 py-2"
        >
          {GARMENT_CATEGORIES.map((c) => (
            <optgroup key={c} label={CATEGORY_LABELS[c]}>
              <option value={`c:${c}`}>{CATEGORY_LABELS[c]}</option>
              {cats.data
                ?.filter((k) => k.base === c)
                .map((k) => (
                  <option key={k.id} value={`k:${k.id}`}>
                    {k.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="mt-1.5 text-xs opacity-60">
        {update.isPending
          ? "Moviendo…"
          : "Si cambias el tipo (p. ej. de pantalón a chaqueta), recibe un código nuevo. "}
        <Link to="/closet/categories" className="underline">
          Crear categoría
        </Link>
      </p>
      {update.isError && <p className="mt-1 text-xs text-terracota">{update.error.message}</p>}
    </section>
  );
}

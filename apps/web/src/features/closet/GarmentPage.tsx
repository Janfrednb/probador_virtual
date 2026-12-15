import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CATEGORY_LABELS, FIT_LABELS, GARMENT_FITS, STATUS_LABELS, type GarmentFit } from "@pv/shared";
import { useGarment, useUpdateGarment, type GarmentDetail, type GarmentPatch } from "./garments.ts";

const cop = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

export function GarmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const garment = useGarment(id);
  const [editing, setEditing] = useState(false);
  const g = garment.data;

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
          {(g?.photoUrl ?? g?.thumbUrl) && (
            <img src={g.photoUrl ?? g.thumbUrl!} alt={g.code ?? ""} className="h-full w-full object-cover" />
          )}
        </div>
      </div>

      <div className="px-5">
        {garment.isError ? (
          <p className="mt-6 text-sm text-terracota">No se encontró la prenda.</p>
        ) : !g ? (
          <p className="mt-6 text-sm opacity-60">Cargando…</p>
        ) : (
          <>
            <header className="mt-5 flex items-start justify-between gap-3">
              <div>
                <h1 className="text-3xl font-semibold tracking-tight">{g.code}</h1>
                <p className="text-sm opacity-60">
                  {g.category ? CATEGORY_LABELS[g.category] : "Sin categoría"}
                  {g.subcategory ? ` · ${g.subcategory}` : ""}
                </p>
              </div>
              <span className="mt-1 rounded-full bg-arena px-3 py-1 text-xs">{STATUS_LABELS[g.status]}</span>
            </header>

            {editing ? (
              <EditForm g={g} onDone={() => setEditing(false)} />
            ) : (
              <>
                <dl className="mt-5 divide-y divide-arena rounded-2xl bg-white/50 text-sm">
                  <Row label="Color" value={g.primaryColor} />
                  <Row label="Fit" value={g.fit ? FIT_LABELS[g.fit] : null} />
                  <Row label="Marca" value={g.brand} />
                  <Row label="Talla" value={g.size} />
                  <Row label="Precio" value={g.priceCop != null ? cop.format(g.priceCop) : null} />
                  <Row
                    label="Comprada"
                    value={g.purchasedAt ? new Date(g.purchasedAt).toLocaleDateString("es-CO", { timeZone: "UTC", dateStyle: "medium" }) : null}
                  />
                  <Row
                    label="Usos"
                    value={g.wearCount > 0 && g.priceCop ? `${g.wearCount} · ${cop.format(g.priceCop / g.wearCount)} por uso` : String(g.wearCount)}
                  />
                </dl>
                {g.notes && <p className="mt-4 text-sm whitespace-pre-line">{g.notes}</p>}
                <button
                  onClick={() => setEditing(true)}
                  disabled={garment.isPlaceholderData}
                  className="mt-5 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
                >
                  Editar datos
                </button>
                {g.photoUrl && (
                  <a href={g.photoUrl} target="_blank" rel="noreferrer" className="mt-3 block text-center text-sm underline opacity-60">
                    Ver foto completa
                  </a>
                )}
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

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-4 px-4 py-2.5">
      <dt className="opacity-60">{label}</dt>
      <dd className={`text-right ${value ? "" : "opacity-30"}`}>{value ?? "—"}</dd>
    </div>
  );
}

function EditForm({ g, onDone }: { g: GarmentDetail; onDone: () => void }) {
  const update = useUpdateGarment(g.id);
  const [f, setF] = useState({
    primaryColor: g.primaryColor ?? "",
    fit: g.fit ?? "",
    subcategory: g.subcategory ?? "",
    brand: g.brand ?? "",
    size: g.size ?? "",
    priceCop: g.priceCop != null ? String(g.priceCop) : "",
    purchasedAt: g.purchasedAt?.slice(0, 10) ?? "",
    notes: g.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const price = f.priceCop.replace(/\D/g, "");
    const patch: GarmentPatch = {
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

  const input = "w-full rounded-xl bg-arena px-3 py-2.5 text-sm focus:ring-2 focus:ring-camel focus:outline-none";
  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Color">
          <input className={input} value={f.primaryColor} onChange={set("primaryColor")} placeholder="beige" maxLength={40} />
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
          <input className={input} value={f.subcategory} onChange={set("subcategory")} placeholder="camisa oxford" maxLength={60} />
        </Field>
        <Field label="Marca">
          <input className={input} value={f.brand} onChange={set("brand")} maxLength={60} />
        </Field>
        <Field label="Talla">
          <input className={input} value={f.size} onChange={set("size")} maxLength={20} />
        </Field>
        <Field label="Precio (COP)">
          <input className={input} value={f.priceCop} onChange={set("priceCop")} inputMode="numeric" placeholder="89000" />
        </Field>
        <Field label="Fecha de compra">
          <input className={input} type="date" value={f.purchasedAt} onChange={set("purchasedAt")} />
        </Field>
      </div>
      <Field label="Notas">
        <textarea className={`${input} min-h-20`} value={f.notes} onChange={set("notes")} maxLength={500} />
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

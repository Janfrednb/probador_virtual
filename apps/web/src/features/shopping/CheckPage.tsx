import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CATEGORY_LABELS } from "@pv/shared";
import {
  cop,
  useAddCheck,
  useCheck,
  useCheckPurchase,
  type Decision,
  type PurchaseCheckView,
} from "./shopping.ts";

const DECISION: Record<Decision, { title: string; cls: string }> = {
  comprar: { title: "Cómprala", cls: "bg-oliva text-hueso" },
  comprar_en_descuento: { title: "Espera un descuento", cls: "bg-camel text-carbon" },
  no_comprar: { title: "No la compres", cls: "bg-terracota text-hueso" },
};
const FAVORS = { si: "Sí", regular: "Regular", no: "No" } as const;

/** "¿Lo compro?": foto en la tienda o captura de la web (hasta 3), con precio si lo sabes. */
export function CheckPage() {
  const nav = useNavigate();
  const check = useCheckPurchase();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  const [price, setPrice] = useState("");
  const [store, setStore] = useState("");

  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const submit = () => {
    const n = Number(price.replace(/\D/g, ""));
    check.mutate(
      { files, priceCop: n > 0 ? n : null, store: store.trim() || null },
      { onSuccess: (c) => nav(`/shopping/check/${c.id}`, { replace: true }) },
    );
  };

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-24">
      <Link to="/shopping" className="text-sm opacity-60">
        ← Compras
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">¿Lo compro?</h1>
      <p className="mt-1 text-sm opacity-60">
        Toma una foto de la prenda en la tienda o una captura de la web. Te digo con cuántas de tus
        prendas combina, cuántas pintas nuevas te abre y si vale lo que cuesta.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          setFiles([...(e.target.files ?? [])].slice(0, 3));
          e.target.value = "";
        }}
      />
      {previews.length > 0 ? (
        <div className="mt-5 flex gap-2">
          {previews.map((u) => (
            <img key={u} src={u} alt="" className="h-36 w-28 rounded-xl object-cover" />
          ))}
          <button
            onClick={() => inputRef.current?.click()}
            className="h-36 w-20 rounded-xl border border-dashed border-carbon/30 text-xs"
          >
            Cambiar
          </button>
        </div>
      ) : (
        <button
          onClick={() => inputRef.current?.click()}
          className="mt-5 w-full rounded-2xl border border-dashed border-carbon/30 py-10 text-sm"
        >
          Elegir foto o captura (hasta 3)
        </button>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <label className="block">
          <span className="text-xs opacity-70">Precio (si lo sabes)</span>
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="numeric"
            placeholder="129.900"
            className="mt-1 block w-full rounded-xl bg-arena px-3 py-2.5"
          />
        </label>
        <label className="block">
          <span className="text-xs opacity-70">Tienda</span>
          <input
            value={store}
            onChange={(e) => setStore(e.target.value)}
            maxLength={40}
            placeholder="Koaj, Zara…"
            className="mt-1 block w-full rounded-xl bg-arena px-3 py-2.5"
          />
        </label>
      </div>

      <button
        disabled={files.length === 0 || check.isPending}
        onClick={submit}
        className="mt-5 w-full rounded-full bg-carbon py-3.5 font-medium text-hueso disabled:opacity-40"
      >
        {check.isPending ? "Revisando con tu clóset… (≈ 20 s)" : "¿La compro?"}
      </button>
      {check.isError && (
        <p role="alert" className="mt-2 text-sm text-terracota">
          {check.error.message}
        </p>
      )}
    </main>
  );
}

/** Resultado de "¿Lo compro?". */
export function CheckResultPage() {
  const { id } = useParams();
  const q = useCheck(id);
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-24">
      <Link to="/shopping" className="text-sm opacity-60">
        ← Compras
      </Link>
      {q.isPending && <p className="mt-6 text-sm opacity-60">Cargando…</p>}
      {q.isError && <p className="mt-6 text-sm text-terracota">No se encontró esta consulta.</p>}
      {q.data && <Result v={q.data} />}
    </main>
  );
}

function Result({ v }: { v: PurchaseCheckView }) {
  const add = useAddCheck(v.id);
  const c = v.check;
  if (!c) return <p className="mt-6 text-sm text-terracota">No se pudo revisar esta prenda.</p>;
  const d = DECISION[c.decision];
  const byCode = new Map(v.garments.map((g) => [g.code, g]));
  const combos = Object.entries(c.impact.combinesWith);
  return (
    <>
      <div className="mt-3 flex gap-3">
        {v.photoUrls[0] && (
          <img
            crossOrigin="anonymous"
            src={v.photoUrls[0]}
            alt=""
            className="h-40 w-30 shrink-0 rounded-xl bg-arena object-contain"
          />
        )}
        <div className="min-w-0">
          <p className="text-xs opacity-60">
            {CATEGORY_LABELS[c.item.category]}
            {c.item.store && ` · ${c.item.store}`}
          </p>
          <h1 className="text-lg leading-snug font-semibold">{c.item.description}</h1>
          {c.item.priceCop != null && <p className="mt-1 text-sm">{cop(c.item.priceCop)}</p>}
          <span className={`mt-2 inline-block rounded-full px-3 py-1 text-sm font-medium ${d.cls}`}>
            {d.title}
          </span>
        </div>
      </div>

      {!c.ai.calidad_foto.ok && c.ai.calidad_foto.problema && (
        <p className="mt-3 rounded-xl bg-arena px-3 py-2 text-xs">⚠ {c.ai.calidad_foto.problema}</p>
      )}
      <p className="mt-4 text-sm">{c.ai.razon}</p>
      {c.adjustment && <p className="mt-1 text-sm font-medium text-terracota">{c.adjustment}</p>}
      {c.decision === "comprar_en_descuento" && c.ai.precio_objetivo_cop && (
        <p className="mt-1 text-sm">
          Precio objetivo: {cop(c.ai.precio_objetivo_cop.min)} – {cop(c.ai.precio_objetivo_cop.max)}
        </p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <Stat
          label="Pintas nuevas"
          value={
            c.impact.newOutfits > 0
              ? String(c.impact.newOutfits)
              : c.impact.improves > 0
                ? `Complementa ${c.impact.improves}`
                : "0"
          }
        />
        <Stat
          label="Combina con"
          value={`${c.impact.combinesCount} prenda${c.impact.combinesCount === 1 ? "" : "s"}`}
        />
        <Stat
          label="Costo por uso"
          value={c.costPerUseCop != null ? cop(c.costPerUseCop) : "—"}
          hint={`${c.usesPerYear} usos al año`}
        />
        <Stat label="Te queda este mes" value={cop(c.remainingThisMonthCop)} />
      </dl>
      <p className="mt-1 text-xs opacity-60">Usos: {c.ai.supuesto_usos}</p>

      <section className="mt-4 rounded-2xl bg-arena p-3 text-sm">
        <p>
          <span className="font-medium">Color:</span> {FAVORS[c.ai.favorece.color]} ·{" "}
          <span className="font-medium">Corte:</span> {FAVORS[c.ai.favorece.fit]}
        </p>
        <p className="mt-1 text-xs opacity-80">{c.ai.favorece.explicacion}</p>
      </section>

      {c.ai.repite.length > 0 && (
        <p className="mt-3 text-sm">
          <span className="font-medium">Ya tienes algo igual:</span> {c.ai.repite.join(", ")}
        </p>
      )}
      {c.listMatch && (
        <p className="mt-3 text-sm">
          ✓ Cubre una idea de tu lista: <em>{c.listMatch.description}</em>
        </p>
      )}

      {combos.length > 0 && (
        <section className="mt-4">
          <h2 className="text-sm font-medium">Combina con</h2>
          {combos.map(([cat, codes]) => (
            <div key={cat} className="mt-2">
              <p className="text-xs opacity-60">
                {CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS]}
              </p>
              <div className="mt-1 flex gap-1.5 overflow-x-auto">
                {codes!.map((code) => {
                  const g = byCode.get(code);
                  const src = g?.cutoutUrl ?? g?.thumbUrl;
                  return (
                    <Link
                      key={code}
                      to={g ? `/closet/g/${g.id}` : "#"}
                      className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-arena"
                    >
                      {src && (
                        <img
                          crossOrigin="anonymous"
                          src={src}
                          alt=""
                          className={`h-full w-full ${g?.cutoutUrl ? "object-contain p-0.5" : "object-cover"}`}
                        />
                      )}
                      <span className="absolute bottom-0.5 left-0.5 rounded-full bg-hueso/85 px-1 text-[9px] font-semibold">
                        {code}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      )}

      <p className="mt-4 rounded-xl bg-arena px-3 py-2 text-sm">
        <span className="font-medium">Siguiente paso:</span> {c.ai.siguiente_paso}
      </p>

      <div className="mt-5 space-y-2">
        {v.inList?.status === "BOUGHT" ? (
          <p className="text-center text-sm">
            ✓ Anotada como comprada.{" "}
            <Link to={`/closet/add?category=${c.item.category}`} className="underline">
              Súbela a tu clóset
            </Link>
          </p>
        ) : (
          <>
            <button
              disabled={add.isPending}
              onClick={() => add.mutate(true)}
              className="w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso"
            >
              La compré
            </button>
            <button
              disabled={add.isPending || !!v.inList}
              onClick={() => add.mutate(false)}
              className="w-full rounded-full bg-arena py-3 text-sm disabled:opacity-60"
            >
              {v.inList ? "✓ En tu lista de compras" : "Agregar a mi lista"}
            </button>
          </>
        )}
        {add.isError && <p className="text-sm text-terracota">{add.error.message}</p>}
        <Link to="/shopping/check" className="block pt-1 text-center text-sm underline opacity-70">
          Revisar otra prenda
        </Link>
      </div>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-arena px-3 py-2">
      <dt className="text-xs opacity-60">{label}</dt>
      <dd className="font-medium">{value}</dd>
      {hint && <dd className="text-[11px] opacity-60">{hint}</dd>}
    </div>
  );
}

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { barberCardPng, shareOrDownload } from "./barberCard.ts";
import { useDeleteHair, useHairCheck, type HairCheck, type HairResult } from "./hair.ts";

const fecha = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" });

/** Resultado de pelo y barba: análisis, 2 cortes, barba, peinado, antes/después. */
export function HairResultPage() {
  const { id = "" } = useParams();
  const q = useHairCheck(id);
  const navigate = useNavigate();
  const del = useDeleteHair();
  const [cutIdx, setCutIdx] = useState(0);
  const [card, setCard] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (q.isError)
    return (
      <main className="mx-auto max-w-md px-5 pt-6">
        <Link to="/hair" className="text-sm opacity-60">
          ← Pelo y barba
        </Link>
        <p className="mt-6 text-sm">No se encontró este análisis.</p>
      </main>
    );
  const c = q.data;
  const r = c?.result;
  if (!c || !r)
    return <p className="mt-20 animate-pulse text-center text-sm opacity-60">Cargando…</p>;
  const cut = r.cortes[Math.min(cutIdx, r.cortes.length - 1)]!;

  if (card) return <BarberCard r={r} cutIdx={cutIdx} onClose={() => setCard(false)} />;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/hair" className="text-sm opacity-60">
        ← Pelo y barba
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Tu corte</h1>
      <p className="text-xs opacity-50">{fecha(c.createdAt)}</p>

      <Photos c={c} />

      {!r.calidad_fotos.ok && r.calidad_fotos.problema && (
        <p className="mt-3 rounded-xl bg-terracota/10 px-3 py-2 text-xs">
          Ojo con las fotos: {r.calidad_fotos.problema}
        </p>
      )}

      {r.comparacion_antes_despues && (
        <section className="mt-4 rounded-2xl bg-arena p-4 text-sm">
          <h2 className="font-medium">Antes y después</h2>
          <p className="mt-1 opacity-80">{r.comparacion_antes_despues}</p>
        </section>
      )}

      <section className="mt-4 text-sm">
        <h2 className="font-medium">Lo que ve la IA</h2>
        <p className="mt-1 opacity-80">
          Cara {r.analisis.forma_cara.toLowerCase()} · pelo {r.analisis.pelo.textura}, densidad{" "}
          {r.analisis.pelo.densidad}. {r.analisis.pelo.notas}
        </p>
        {r.analisis.barba && (
          <p className="mt-1 opacity-80">
            Barba más poblada en {r.analisis.barba.zonas_densas.join(", ") || "—"}
            {r.analisis.barba.zonas_menos_densas.length > 0 &&
              `; menos en ${r.analisis.barba.zonas_menos_densas.join(", ")}`}
            .
          </p>
        )}
      </section>

      {r.cortes.length > 1 && (
        <div role="tablist" className="mt-5 grid grid-cols-2 gap-2">
          {r.cortes.map((k, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={i === cutIdx}
              onClick={() => setCutIdx(i)}
              className={`rounded-full px-3 py-2 text-sm ${i === cutIdx ? "bg-carbon text-hueso" : "bg-arena"}`}
            >
              Opción {i + 1}
              {i === 0 && " · la mejor"}
            </button>
          ))}
        </div>
      )}

      <section className="mt-3 rounded-2xl bg-arena p-4 text-sm">
        <h2 className="text-lg font-semibold">{cut.nombre}</h2>
        <p className="mt-1 opacity-80">{cut.por_que}</p>
        <h3 className="mt-3 text-xs font-medium tracking-wide uppercase opacity-60">
          Para el barbero
        </h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {cut.instrucciones_barbero.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
        <p className="mt-3 italic">“{cut.frase_para_pedirlo}”</p>
        <p className="mt-2 text-xs opacity-60">
          Volver cada {cut.mantenimiento_semanas} semana{cut.mantenimiento_semanas === 1 ? "" : "s"}
        </p>
      </section>

      {r.barba && (
        <section className="mt-4 rounded-2xl bg-arena p-4 text-sm">
          <h2 className="font-medium">Barba: {r.barba.estilo}</h2>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {r.barba.largos.map((l, i) => (
              <li key={i}>
                {l.zona}: {l.largo}
              </li>
            ))}
          </ul>
          {r.barba.lineas && <p className="mt-1 opacity-80">{r.barba.lineas}</p>}
        </section>
      )}

      <section className="mt-4 rounded-2xl bg-arena p-4 text-sm">
        <h2 className="font-medium">Peinado diario · {r.peinado.minutos} min</h2>
        <p className="mt-0.5 text-xs opacity-70">Producto: {r.peinado.producto}</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
          {r.peinado.pasos.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ol>
      </section>

      <p className="mt-4 text-sm font-medium">{r.siguiente_paso}</p>

      {confirming ? (
        <div className="mt-6 flex items-center gap-3 text-xs">
          <span>¿Borrar este análisis y sus fotos?</span>
          <button
            disabled={del.isPending}
            onClick={() => del.mutate(c.id, { onSuccess: () => navigate("/hair") })}
            className="rounded-full bg-terracota px-3 py-1 text-hueso"
          >
            Sí, borrar
          </button>
          <button onClick={() => setConfirming(false)} className="underline">
            Cancelar
          </button>
        </div>
      ) : (
        <button
          onClick={() => setConfirming(true)}
          className="mt-6 text-xs text-terracota underline"
        >
          Borrar este análisis y sus fotos
        </button>
      )}

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        <button
          onClick={() => setCard(true)}
          className="w-full rounded-full bg-carbon py-3.5 font-medium text-hueso shadow-lg"
        >
          Tarjeta para el barbero
        </button>
      </div>
    </main>
  );
}

function Photos({ c }: { c: HairCheck }) {
  const shots = [
    ...(c.before?.frontUrl
      ? [{ url: c.before.frontUrl, label: `Antes · ${fecha(c.before.createdAt)}` }]
      : []),
    ...(c.frontUrl ? [{ url: c.frontUrl, label: c.before ? "Ahora" : "De frente" }] : []),
    ...(c.profileUrl ? [{ url: c.profileUrl, label: "De perfil" }] : []),
  ];
  return (
    <div className={`mt-4 grid gap-2 ${shots.length >= 3 ? "grid-cols-3" : "grid-cols-2"}`}>
      {shots.map((s) => (
        <figure key={s.label} className="overflow-hidden rounded-2xl bg-arena">
          <img
            crossOrigin="anonymous"
            src={s.url}
            alt={s.label}
            className="aspect-[3/4] w-full object-cover"
          />
          <figcaption className="px-2 py-1 text-[11px] opacity-70">{s.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** A pantalla completa, letra grande, para mostrarle el celular al barbero o compartirla. */
function BarberCard({
  r,
  cutIdx,
  onClose,
}: {
  r: HairResult;
  cutIdx: number;
  onClose: () => void;
}) {
  const [idx, setIdx] = useState(cutIdx);
  const [status, setStatus] = useState<"idle" | "busy" | "downloaded" | "error">("idle");
  const cut = r.cortes[idx]!;
  const share = async () => {
    setStatus("busy");
    try {
      const out = await shareOrDownload(await barberCardPng(cut, r), "para-el-barbero.png");
      setStatus(out === "downloaded" ? "downloaded" : "idle");
    } catch {
      setStatus("error");
    }
  };
  return (
    <div
      role="dialog"
      aria-label="Tarjeta para el barbero"
      className="fixed inset-0 z-50 overflow-y-auto bg-hueso px-6 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-36"
    >
      <div className="mx-auto max-w-lg">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold tracking-widest text-camel">PARA EL BARBERO</p>
          <button onClick={onClose} className="rounded-full bg-arena px-3 py-1 text-sm">
            Cerrar
          </button>
        </div>
        {r.cortes.length > 1 && (
          <div className="mt-3 flex gap-2">
            {r.cortes.map((_, i) => (
              <button
                key={i}
                onClick={() => setIdx(i)}
                className={`rounded-full px-3 py-1 text-xs ${i === idx ? "bg-carbon text-hueso" : "bg-arena"}`}
              >
                Opción {i + 1}
              </button>
            ))}
          </div>
        )}
        <h2 className="mt-4 text-3xl leading-tight font-bold">{cut.nombre}</h2>
        <p className="mt-3 text-xl italic">“{cut.frase_para_pedirlo}”</p>
        <ul className="mt-5 space-y-3 text-xl leading-snug">
          {cut.instrucciones_barbero.map((t, i) => (
            <li key={i} className="flex gap-3">
              <span aria-hidden className="mt-2.5 h-2.5 w-2.5 shrink-0 rounded-full bg-camel" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        {r.barba && (
          <>
            <p className="mt-8 text-sm font-semibold tracking-widest text-camel">BARBA</p>
            <p className="mt-1 text-2xl font-semibold">{r.barba.estilo}</p>
            <ul className="mt-2 space-y-1.5 text-xl">
              {r.barba.largos.map((l, i) => (
                <li key={i}>
                  {l.zona}: <b>{l.largo}</b>
                </li>
              ))}
              {r.barba.lineas && <li>{r.barba.lineas}</li>}
            </ul>
          </>
        )}
      </div>
      <div className="fixed inset-x-6 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-lg">
        {status === "downloaded" && (
          <p className="mb-2 text-center text-xs opacity-70">Imagen guardada en tus descargas.</p>
        )}
        {status === "error" && (
          <p className="mb-2 text-center text-xs text-terracota">No se pudo crear la imagen.</p>
        )}
        <button
          onClick={() => void share()}
          disabled={status === "busy"}
          className="w-full rounded-full bg-carbon py-3.5 font-medium text-hueso shadow-lg disabled:opacity-50"
        >
          {status === "busy" ? "Creando imagen…" : "Compartir como imagen"}
        </button>
      </div>
    </div>
  );
}

import { Link, useParams } from "react-router";
import { OCCASION_LABELS } from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import {
  VERDICT_STYLE,
  VERDICT_TEXT,
  useEvaluation,
  useEvaluationAction,
  type EvaluationDetail,
} from "./evaluations.ts";

const ADJUST_TYPE: Record<string, string> = {
  con_lo_puesto: "Con lo puesto",
  cambiar_prenda: "Cambiar prenda",
  modisteria: "Modistería",
  comprar: "Comprar",
};

const PHOTO_PROBLEMS: Record<string, string> = {
  oscura: "la foto está oscura",
  borrosa: "la foto está borrosa",
  recortada: "la foto está recortada",
  varias_prendas: "hay varias prendas sueltas",
  no_es_prenda: "no se ve ropa puesta",
  cuerpo_incompleto: "no se ve el cuerpo entero",
};

/** Resultado de la evaluación (2.10) con "Guardar como pinta" y "Me lo puse hoy" (2.11). */
export function EvaluationPage() {
  const { id = "" } = useParams();
  const ev = useEvaluation(id);
  const e = ev.data;
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/evaluate" className="text-sm opacity-60">
        ← Evaluar otra
      </Link>
      {!e ? (
        <p className="mt-6 text-sm opacity-60">{ev.isError ? "No se encontró." : "Cargando…"}</p>
      ) : !e.result ? (
        <p className="mt-6 text-sm text-terracota">
          Esta evaluación no terminó. Intenta otra foto.
        </p>
      ) : (
        <Result e={e} />
      )}
    </main>
  );
}

function Result({ e }: { e: EvaluationDetail }) {
  const r = e.result!;
  const byCode = new Map(e.garments.map((g) => [g.code, g]));
  const action = useEvaluationAction(e.id);
  const done = action.data;

  const chip = (code: string | null) => {
    if (!code) return null;
    const g = byCode.get(code);
    return (
      <Link
        to={g ? `/closet/g/${g.id}` : "#"}
        className="inline-flex items-center gap-1.5 rounded-full bg-hueso py-0.5 pr-2.5 pl-0.5 align-middle text-xs font-semibold"
      >
        {g?.thumbUrl && (
          <img
            crossOrigin="anonymous"
            src={g.thumbUrl}
            alt=""
            className="h-6 w-6 rounded-full object-cover"
          />
        )}
        {code}
      </Link>
    );
  };

  return (
    <>
      <div className="mt-3 flex gap-4">
        {e.photoUrl && (
          <img
            crossOrigin="anonymous"
            src={e.photoUrl}
            alt="Tu pinta"
            className="h-44 w-32 shrink-0 rounded-2xl bg-arena object-cover"
          />
        )}
        <div className="min-w-0">
          {r.veredicto && (
            <span
              className={`inline-block rounded-full px-3 py-1 text-xs font-medium ${VERDICT_STYLE[r.veredicto]}`}
            >
              {VERDICT_TEXT[r.veredicto]}
            </span>
          )}
          <h1 className="mt-2 text-xl leading-snug font-semibold">{r.titular}</h1>
          {r.prendas_usadas.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {r.prendas_usadas.map((c) => (
                <span key={c}>{chip(c)}</span>
              ))}
            </div>
          )}
        </div>
      </div>

      {!r.calidad_foto.ok && r.calidad_foto.problemas.length > 0 && (
        <p className="mt-4 rounded-xl bg-terracota/15 p-3 text-sm">
          Ojo: {r.calidad_foto.problemas.map((p) => PHOTO_PROBLEMS[p] ?? p).join(", ")}. Evalué solo
          lo que se ve.
        </p>
      )}

      {r.lo_que_esta_bien.length > 0 && (
        <section className="mt-5 rounded-2xl bg-arena p-4">
          <h2 className="text-sm font-medium">Lo que está bien</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {r.lo_que_esta_bien.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>
      )}

      {r.ajustes.length > 0 && (
        <section className="mt-3 rounded-2xl bg-arena p-4">
          <h2 className="text-sm font-medium">Ajustes</h2>
          <ol className="mt-2 space-y-3">
            {r.ajustes.map((a, i) => (
              <li key={i} className="text-sm">
                <span className="text-[10px] font-medium tracking-wide uppercase opacity-60">
                  {ADJUST_TYPE[a.tipo] ?? a.tipo} · impacto {a.impacto}
                </span>
                <p className="mt-0.5">{a.accion}</p>
                {(a.prenda || a.reemplazo) && (
                  <p className="mt-1 flex items-center gap-1.5">
                    {chip(a.prenda)}
                    {a.prenda && a.reemplazo && <span aria-hidden>→</span>}
                    {chip(a.reemplazo)}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {r.prendas_no_identificadas.length > 0 && (
        <p className="mt-3 text-xs opacity-60">
          No están en tu clóset (o no las reconocí): {r.prendas_no_identificadas.join(", ")}.
        </p>
      )}
      {r.ocasion_ideal.length > 0 && (
        <p className="mt-2 text-xs opacity-60">
          Ideal para: {r.ocasion_ideal.map((o) => OCCASION_LABELS[o]).join(", ")}.
        </p>
      )}
      {r.siguiente_paso && (
        <p className="mt-4 text-sm">
          <strong>Siguiente paso:</strong> {r.siguiente_paso}
        </p>
      )}

      <div className="mt-6 grid grid-cols-2 gap-2">
        <button
          disabled={action.isPending || !!e.outfitId}
          onClick={() => action.mutate("save-outfit")}
          className="rounded-full bg-arena py-3 text-sm font-medium disabled:opacity-60"
        >
          {e.outfitId ? "Guardada ✓" : "Guardar como pinta"}
        </button>
        <button
          disabled={action.isPending || done?.counted !== undefined}
          onClick={() => action.mutate("wore-today")}
          className="rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-60"
        >
          {done?.counted !== undefined ? "Registrado hoy ✓" : "Me lo puse hoy"}
        </button>
      </div>
      {done?.counted === false && (
        <p className="mt-2 text-center text-xs opacity-60">Ya estaba registrado para hoy.</p>
      )}
      {action.error && (
        <p className="mt-2 text-center text-sm text-terracota">
          {action.error instanceof ApiError
            ? action.error.message
            : "No se pudo. Intenta de nuevo."}
        </p>
      )}
    </>
  );
}

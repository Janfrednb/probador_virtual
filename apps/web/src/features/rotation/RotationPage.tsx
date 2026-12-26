import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  ACTION_LABELS,
  CAUSE_LABELS,
  cop,
  isAnalyzing,
  useActOnAlert,
  useAlerts,
  useAnalyze,
  useOutgoing,
  type AlertAction,
  type Analysis,
  type AnalysisStatus,
  type OutgoingGarment,
  type RotationAlert,
} from "./rotation.ts";
import type { CardGarment } from "../probador/matches.ts";

/** Prendas olvidadas (30 y 90 días) y "Salir de la ropa" (Fase 4). */
export function RotationPage() {
  const [tab, setTab] = useState<"alerts" | "out">(() =>
    new URLSearchParams(window.location.search).get("tab") === "out" ? "out" : "alerts",
  );
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Prendas olvidadas</h1>
      <div className="mt-3 flex gap-1.5" role="tablist">
        <TabButton on={tab === "alerts"} onClick={() => setTab("alerts")}>
          Sin usar
        </TabButton>
        <TabButton on={tab === "out"} onClick={() => setTab("out")}>
          Salir de la ropa
        </TabButton>
      </div>
      {tab === "alerts" ? <Alerts /> : <Outgoing />}
    </main>
  );
}

function TabButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-sm ${on ? "bg-carbon text-hueso" : "bg-arena"}`}
    >
      {children}
    </button>
  );
}

function Alerts() {
  const alerts = useAlerts();
  const list = alerts.data ?? [];
  if (alerts.isPending) return <p className="mt-6 text-sm opacity-60">Cargando…</p>;
  if (alerts.isError) return <p className="mt-6 text-sm text-terracota">{alerts.error.message}</p>;
  if (list.length === 0)
    return (
      <p className="mt-6 text-sm opacity-70">
        Nada pendiente: todas tus prendas activas se usaron en los últimos 30 días (o ya decidiste
        qué hacer con ellas).
      </p>
    );
  return (
    <>
      <p className="mt-3 text-sm opacity-70">
        Prendas que no registras hace rato. Decide qué hacer con cada una; si te la pones, la alerta
        se cierra sola.
      </p>
      <ul className="mt-4 space-y-3">
        {list.map((a) => (
          <AlertCard key={a.id} a={a} />
        ))}
      </ul>
    </>
  );
}

function GarmentLink({ g, big }: { g: CardGarment; big?: boolean }) {
  const src = g.cutoutUrl ?? g.thumbUrl;
  return (
    <Link
      to={`/closet/g/${g.id}`}
      className={`relative block shrink-0 overflow-hidden rounded-xl bg-hueso ${big ? "h-28 w-21" : "h-16 w-12"}`}
    >
      {src && (
        <img
          crossOrigin="anonymous"
          src={src}
          alt={g.code ?? ""}
          className={`h-full w-full ${g.cutoutUrl ? "object-contain p-1" : "object-cover"}`}
        />
      )}
      <span className="absolute bottom-1 left-1 rounded-full bg-hueso/85 px-1.5 text-[10px] font-semibold">
        {g.code}
      </span>
    </Link>
  );
}

const idleText = (days: number, wearCount: number) =>
  wearCount === 0 ? `Nunca registrada (${days} días en tu clóset)` : `Sin usar hace ${days} días`;

function AlertCard({ a }: { a: RotationAlert }) {
  const act = useActOnAlert();
  const analyze = useAnalyze();
  const g = a.garment;
  const doAct = (action: AlertAction) => act.mutate({ id: a.id, action });
  const decide = a.type === "DECIDE_90D";
  return (
    <li className="rounded-2xl bg-arena p-3">
      <div className="flex gap-3">
        <GarmentLink g={g} big />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{g.name ?? g.subcategory ?? g.code}</p>
          <p className={`text-xs ${decide ? "font-semibold text-terracota" : "opacity-70"}`}>
            {idleText(g.idleDays, g.wearCount)}
          </p>
          <p className="mt-0.5 text-xs opacity-70">
            Usada {g.wearCount} {g.wearCount === 1 ? "vez" : "veces"}
            {g.costPerUse != null && ` · ${cop.format(g.costPerUse)} por uso`}
          </p>
          {decide && <p className="mt-1 text-xs">Lleva 3 meses: toca decidir.</p>}
        </div>
      </div>

      <AnalysisBlock
        status={g.analysisStatus}
        analysis={g.analysis}
        onAsk={() => analyze.mutate({ garmentId: g.id })}
        asking={analyze.isPending}
        error={analyze.error?.message}
      />

      <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
        <ActButton onClick={() => doAct("probar")} strong>
          La pruebo esta semana
        </ActButton>
        <ActButton onClick={() => doAct("arreglar")}>Arreglar</ActButton>
        <ActButton onClick={() => doAct("vender")}>Vender</ActButton>
        <ActButton onClick={() => doAct("regalar")}>Regalar</ActButton>
        <ActButton onClick={() => doAct("snooze")}>Recordar en 30 días</ActButton>
      </div>
    </li>
  );
}

function ActButton({
  onClick,
  strong,
  children,
}: {
  onClick: () => void;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 ${strong ? "bg-carbon text-hueso" : "bg-hueso"}`}
    >
      {children}
    </button>
  );
}

/** El análisis de la IA: por qué no se usa y qué hacer. */
export function AnalysisBlock({
  status,
  analysis,
  onAsk,
  asking,
  error,
}: {
  status: AnalysisStatus;
  analysis: Analysis | null;
  onAsk: () => void;
  asking: boolean;
  error?: string;
}) {
  if (isAnalyzing(status) || asking)
    return (
      <p role="status" className="mt-3 animate-pulse text-xs opacity-70">
        Analizando la prenda…
      </p>
    );
  if (!analysis)
    return (
      <div className="mt-3">
        <button onClick={onAsk} className="text-xs font-medium underline">
          ¿Por qué no la uso? (IA)
        </button>
        {status === "ERROR" && (
          <p className="mt-1 text-xs text-terracota">No se pudo analizar. Intenta de nuevo.</p>
        )}
        {error && <p className="mt-1 text-xs text-terracota">{error}</p>}
      </div>
    );
  return (
    <div className="mt-3 rounded-xl bg-hueso/70 p-3 text-xs">
      <p className="text-sm font-semibold">{ACTION_LABELS[analysis.accion]}</p>
      <ul className="mt-1.5 space-y-1">
        {analysis.causas.map((c, i) => (
          <li key={i}>
            <span className="font-medium">{CAUSE_LABELS[c.tipo] ?? c.tipo}: </span>
            {c.explicacion}
          </li>
        ))}
      </ul>
      {analysis.outfit_para_probar.length > 0 && (
        <p className="mt-1.5">
          <span className="font-medium">Pruébala con: </span>
          {analysis.outfit_para_probar.join(" + ")}
        </p>
      )}
      {analysis.arreglo && (
        <p className="mt-1.5">
          <span className="font-medium">Arreglo: </span>
          {analysis.arreglo.descripcion} ({cop.format(analysis.arreglo.costo_min)} –{" "}
          {cop.format(analysis.arreglo.costo_max)})
        </p>
      )}
      {analysis.marketplace && (
        <p className="mt-1.5">
          <span className="font-medium">Precio sugerido: </span>
          {cop.format(analysis.marketplace.precio_min)} –{" "}
          {cop.format(analysis.marketplace.precio_max)}
        </p>
      )}
      <p className="mt-1.5 italic">{analysis.siguiente_paso}</p>
    </div>
  );
}

function Outgoing() {
  const out = useOutgoing();
  const list = out.data ?? [];
  if (out.isPending) return <p className="mt-6 text-sm opacity-60">Cargando…</p>;
  if (list.length === 0)
    return (
      <p className="mt-6 text-sm opacity-70">
        Aquí aparecen las prendas que marques para vender o regalar, con un anuncio listo para
        Marketplace.
      </p>
    );
  const sell = list.filter((g) => g.status === "TO_SELL");
  const give = list.filter((g) => g.status === "TO_GIVE");
  return (
    <>
      {sell.length > 0 && (
        <section className="mt-5">
          <h2 className="text-sm font-medium">Para vender ({sell.length})</h2>
          <ul className="mt-2 space-y-3">
            {sell.map((g) => (
              <SellCard key={g.id} g={g} />
            ))}
          </ul>
        </section>
      )}
      {give.length > 0 && (
        <section className="mt-6">
          <h2 className="text-sm font-medium">Para regalar ({give.length})</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {give.map((g) => (
              <li key={g.id}>
                <GarmentLink g={g} big />
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-6 text-xs opacity-60">
        Cuando la vendas o la regales, márcala así en su ficha y sale del inventario.
      </p>
    </>
  );
}

function SellCard({ g }: { g: OutgoingGarment }) {
  const analyze = useAnalyze();
  const [copied, setCopied] = useState(false);
  const busy = isAnalyzing(g.analysisStatus) || analyze.isPending;
  const copy = async () => {
    if (!g.marketplaceText) return;
    await navigator.clipboard?.writeText(g.marketplaceText).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <li className="rounded-2xl bg-arena p-3">
      <div className="flex gap-3">
        <GarmentLink g={g} big />
        <div className="min-w-0 flex-1 text-sm">
          {g.marketplaceText ? (
            <p className="text-xs whitespace-pre-line">{g.marketplaceText}</p>
          ) : busy ? (
            <p role="status" className="animate-pulse text-xs opacity-70">
              Escribiendo el anuncio…
            </p>
          ) : (
            <p className="text-xs opacity-70">Sin anuncio todavía.</p>
          )}
        </div>
      </div>
      <div className="mt-3 flex gap-1.5 text-xs">
        {g.marketplaceText && (
          <button onClick={copy} className="rounded-full bg-carbon px-3 py-1.5 text-hueso">
            {copied ? "Copiado ✓" : "Copiar anuncio"}
          </button>
        )}
        <button
          disabled={busy}
          onClick={() => analyze.mutate({ garmentId: g.id, sell: true })}
          className="rounded-full bg-hueso px-3 py-1.5 disabled:opacity-40"
        >
          {g.marketplaceText ? "Reescribir" : "Escribir anuncio (IA)"}
        </button>
      </div>
      {analyze.isError && <p className="mt-1 text-xs text-terracota">{analyze.error.message}</p>}
    </li>
  );
}

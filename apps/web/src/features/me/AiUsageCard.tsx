import { useQuery } from "@tanstack/react-query";
import type { AiUsageReport } from "@pv/shared";
import { api } from "../../lib/api.ts";

const TASK_LABELS: Record<string, string> = {
  tag_garment: "Etiquetar prendas",
  plan_trip: "Viajes",
  style_profile: "Perfil de estilo",
  evaluate_outfit: "Evaluar pintas",
  favorite_outfits: "Pintas favoritas",
  matches: "Probador",
  plan_week: "Plan semanal",
  analyze_garment: "Prendas olvidadas",
  chat: "Chat con el asesor",
  recreate_look: "Inspiración",
  shopping_gaps: "Lista de compras",
  buy_filter: "¿Lo compro?",
  hair_beard: "Pelo y barba",
};

/** Uso de la IA (2.13): cuántas veces hoy frente al tope y costo estimado del mes. */
export function AiUsageCard() {
  const usage = useQuery({
    queryKey: ["me", "ai-usage"],
    queryFn: () => api<AiUsageReport>("/v1/me/ai-usage"),
    staleTime: 60_000,
  });
  const u = usage.data;
  if (!u) return null;
  const pct = Math.min(100, Math.round((u.today.calls / u.today.limit) * 100));
  return (
    <section className="mt-2 rounded-2xl bg-arena px-4 py-3">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium">Uso de la IA hoy</span>
        <span className="text-xs opacity-60">
          {u.today.calls} de {u.today.limit}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hueso">
        <div
          className={`h-full rounded-full ${pct >= 90 ? "bg-terracota" : "bg-camel"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-2 text-xs opacity-60">
        Este mes: {u.month.calls} {u.month.calls === 1 ? "uso" : "usos"}, unos US$
        {u.month.costUsd.toFixed(2)} (estimado)
        {u.month.byTask.length > 0 &&
          ` · ${u.month.byTask
            .map((t) => `${TASK_LABELS[t.task] ?? t.task} US$${t.costUsd.toFixed(2)}`)
            .join(" · ")}`}
      </p>
    </section>
  );
}

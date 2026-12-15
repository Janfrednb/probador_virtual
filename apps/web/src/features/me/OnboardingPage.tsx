import { useState, type ComponentType } from "react";
import { Navigate, useNavigate } from "react-router";
import { BasicsSection, RulesSection, TastesSection, WeekSection } from "./sections.tsx";
import {
  draftFromMe,
  patchFromDraft,
  useMe,
  useUpdateMe,
  type Draft,
  type DraftKey,
} from "./me.ts";

interface Step {
  title: string;
  subtitle: string;
  keys: readonly DraftKey[];
  Section: ComponentType<{ draft: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void }>;
  optional?: boolean;
}

const STEPS: Step[] = [
  {
    title: "Lo básico",
    subtitle: "Para que las sugerencias te queden bien y respeten tu bolsillo.",
    keys: ["displayName", "heightCm", "city", "sizes", "monthlyBudgetCop"],
    Section: BasicsSection,
  },
  {
    title: "Tu semana",
    subtitle: "Así sé para qué ocasiones armar outfits.",
    keys: ["weeklyOccasions"],
    Section: WeekSection,
    optional: true,
  },
  {
    title: "Tus gustos",
    subtitle: "Toca lo que te gusta y lo que no. Puedes cambiarlo cuando quieras.",
    keys: ["stylesLiked", "stylesDisliked", "preferredStores"],
    Section: TastesSection,
    optional: true,
  },
  {
    title: "Tus reglas",
    subtitle: "Lo que ya sabes que te funciona (o que nunca harías).",
    keys: ["declaredRules", "references"],
    Section: RulesSection,
    optional: true,
  },
];

/** Onboarding (1.7): 4 pasos cortos; cada paso se guarda al avanzar, así no se pierde nada. */
export function OnboardingPage() {
  const me = useMe();
  if (me.isPending) return <p className="p-6 text-sm opacity-60">Cargando…</p>;
  if (me.isError) return <p className="p-6 text-sm text-terracota">Sin conexión con la API.</p>;
  if (me.data.onboardedAt) return <Navigate to="/closet" replace />;
  return <Wizard initial={draftFromMe(me.data)} />;
}

function Wizard({ initial }: { initial: Draft }) {
  const [draft, setDraft] = useState(initial);
  const [i, setI] = useState(0);
  const update = useUpdateMe();
  const navigate = useNavigate();
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  async function next(save: boolean) {
    const patch = save ? patchFromDraft(draft, step.keys) : {};
    await update.mutateAsync(last ? { ...patch, completeOnboarding: true } : patch);
    if (last) navigate("/closet", { replace: true });
    else {
      setI(i + 1);
      window.scrollTo({ top: 0 });
    }
  }

  const missingCity = i === 0 && !draft.city.trim();

  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col px-5 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <div className="flex gap-1.5" aria-label={`Paso ${i + 1} de ${STEPS.length}`}>
        {STEPS.map((_, k) => (
          <div key={k} className={`h-1 flex-1 rounded-full ${k <= i ? "bg-carbon" : "bg-arena"}`} />
        ))}
      </div>
      <p className="mt-4 text-xs opacity-50">
        Paso {i + 1} de {STEPS.length}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{step.title}</h1>
      <p className="mt-1 text-sm opacity-60">{step.subtitle}</p>

      <div className="mt-6 flex-1">
        <step.Section draft={draft} set={set} />
      </div>

      {update.isError && (
        <p className="mt-4 text-sm text-terracota">No se pudo guardar: {update.error.message}</p>
      )}

      <div className="mt-8 flex items-center gap-3">
        {i > 0 && (
          <button
            type="button"
            onClick={() => setI(i - 1)}
            className="rounded-full bg-arena px-5 py-3.5 text-sm"
            disabled={update.isPending}
          >
            Atrás
          </button>
        )}
        {step.optional && (
          <button
            type="button"
            onClick={() => next(false)}
            disabled={update.isPending}
            className="px-2 py-3.5 text-sm underline opacity-60"
          >
            Saltar
          </button>
        )}
        <button
          type="button"
          onClick={() => next(true)}
          disabled={update.isPending || missingCity}
          className="ml-auto flex-1 rounded-full bg-carbon py-3.5 text-sm font-medium text-hueso disabled:opacity-40"
        >
          {update.isPending ? "Guardando…" : last ? "Terminar" : "Siguiente"}
        </button>
      </div>
    </main>
  );
}

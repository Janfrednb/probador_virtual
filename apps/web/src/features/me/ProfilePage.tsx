import { useMemo, useState } from "react";
import { Link } from "react-router";
import { PrivacySection } from "./PrivacySection.tsx";
import { InstallCard } from "./InstallCard.tsx";
import { AiUsageCard } from "./AiUsageCard.tsx";
import { supabase } from "../../lib/supabase.ts";
import { BasicsSection, RulesSection, TastesSection, WeekSection } from "./sections.tsx";
import {
  draftFromMe,
  patchFromDraft,
  useMe,
  useUpdateMe,
  type Draft,
  type DraftKey,
} from "./me.ts";

const ALL_KEYS: readonly DraftKey[] = [
  "displayName",
  "heightCm",
  "city",
  "sizes",
  "monthlyBudgetCop",
  "weeklyOccasions",
  "stylesLiked",
  "stylesDisliked",
  "preferredStores",
  "declaredRules",
  "references",
];

/** Mis datos: todo lo del onboarding en una sola pantalla, editable. */
export function ProfilePage() {
  const me = useMe();
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mis datos</h1>
      <Link
        to="/me/style"
        className="mt-4 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
      >
        <span>
          <span className="block text-sm font-medium">Mi estilo</span>
          <span className="block text-xs opacity-60">
            Estilo objetivo, paleta, prioridades y reglas
          </span>
        </span>
        <span aria-hidden>→</span>
      </Link>
      <Link
        to="/me/photos"
        className="mt-2 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
      >
        <span>
          <span className="block text-sm font-medium">Mis fotos</span>
          <span className="block text-xs opacity-60">Cuerpo y cara, para tu perfil de estilo</span>
        </span>
        <span aria-hidden>→</span>
      </Link>
      <AiUsageCard />
      <InstallCard />
      {me.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : me.isError ? (
        <p className="mt-6 text-sm text-terracota">Sin conexión con la API.</p>
      ) : (
        <>
          <Editor key={me.data.id} initial={draftFromMe(me.data)} />
          <PrivacySection me={me.data} />
        </>
      )}
      <button
        onClick={() => supabase.auth.signOut()}
        className="mt-10 block w-full text-center text-sm underline opacity-60"
      >
        Cerrar sesión
      </button>
    </main>
  );
}

function Editor({ initial }: { initial: Draft }) {
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(false);
  const update = useUpdateMe();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setSaved(false);
  };
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);

  async function save() {
    const me = await update.mutateAsync(patchFromDraft(draft, ALL_KEYS));
    setDraft(draftFromMe(me)); // lo que guardó el servidor (tallas en mayúscula, listas sin repetidos…)
    setSaved(true);
  }

  return (
    <>
      <Section title="Lo básico">
        <BasicsSection draft={draft} set={set} />
      </Section>
      <Section title="Tu semana">
        <WeekSection draft={draft} set={set} />
      </Section>
      <Section title="Tus gustos">
        <TastesSection draft={draft} set={set} />
      </Section>
      <Section title="Tus reglas y referencias">
        <RulesSection draft={draft} set={set} />
      </Section>

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        {update.isError && (
          <p className="mb-2 rounded-xl bg-hueso p-2 text-center text-sm text-terracota">
            {update.error.message}
          </p>
        )}
        <button
          type="button"
          onClick={save}
          disabled={!dirty || update.isPending || !draft.city.trim()}
          className="w-full rounded-full bg-carbon py-3.5 text-sm font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {update.isPending ? "Guardando…" : saved && !dirty ? "Guardado ✓" : "Guardar cambios"}
        </button>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

import { useQuery } from "@tanstack/react-query";
import { CATEGORY_LABELS, CATEGORY_PREFIX, GARMENT_CATEGORIES } from "@pv/shared";
import { api } from "../../lib/api.ts";
import { supabase } from "../../lib/supabase.ts";

interface Me {
  id: string;
  displayName: string | null;
  city: string;
  monthlyBudgetCop: number;
}

export function ClosetPage() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/v1/me") });

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-24">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Mi clóset</h1>
          <p className="text-sm opacity-60">
            {me.isPending ? "…" : me.isError ? "Sin conexión con la API" : me.data.city}
          </p>
        </div>
        <button onClick={() => supabase.auth.signOut()} className="text-sm underline opacity-60">
          Salir
        </button>
      </header>

      <ul className="mt-6 grid grid-cols-2 gap-3">
        {GARMENT_CATEGORIES.map((cat) => (
          <li key={cat} className="rounded-2xl bg-arena p-4">
            <span className="text-xs font-semibold text-camel">{CATEGORY_PREFIX[cat]}</span>
            <p className="mt-1 text-sm font-medium">{CATEGORY_LABELS[cat]}</p>
            <p className="mt-2 text-xs opacity-60">0 prendas</p>
          </li>
        ))}
      </ul>
    </main>
  );
}

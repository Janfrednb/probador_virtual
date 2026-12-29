import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { CATEGORY_LABELS } from "@pv/shared";
import { useUpdateMe } from "../me/me.ts";
import {
  cop,
  priceRange,
  SHOPPING_KEY,
  useChecks,
  useDeleteIdea,
  useRefreshIdeas,
  useShopping,
  useUpdateIdea,
  type ShoppingIdea,
} from "./shopping.ts";

const MONTH = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = (iso: string) => {
  const s = MONTH.format(new Date(`${iso}T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const APART: Record<string, string> = {
  over_budget: "Cuesta más que tu presupuesto de un mes",
  no_impact: "Con tu clóset de hoy no abre pintas nuevas",
  no_price: "Sin precio aproximado",
  later: "Para más adelante",
};

/**
 * Fase 5 · Compras: qué comprar primero (por pintas nuevas que abre con tu clóset de hoy),
 * repartido mes a mes sin pasarte del presupuesto, y "¿Lo compro?" antes de pagar.
 */
export function ShoppingPage() {
  const shop = useShopping();
  const refresh = useRefreshIdeas();
  const checks = useChecks();
  const d = shop.data;
  const hasIdeas = !!d && (d.months.some((m) => m.items.length > 0) || d.apart.length > 0);

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-24">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Compras</h1>
      <p className="mt-1 text-sm opacity-60">
        Solo lo que le saca más a tu clóset, mes a mes y sin pasarte del presupuesto.
      </p>

      <Link
        to="/shopping/check"
        className="mt-5 flex items-center justify-between rounded-2xl bg-carbon px-4 py-4 text-hueso"
      >
        <span>
          <span className="block font-medium">¿Lo compro?</span>
          <span className="block text-xs opacity-80">
            Foto en la tienda o captura de la web: te digo si vale la pena
          </span>
        </span>
        <span aria-hidden>→</span>
      </Link>

      {d && <Budget budget={d.budgetCop} spent={d.spentThisMonthCop} />}

      {shop.isPending && <p className="mt-6 text-sm opacity-60">Cargando…</p>}

      {d && !hasIdeas && (
        <section className="mt-6 rounded-2xl bg-arena p-4 text-sm">
          <p className="font-medium">Todavía no hay lista</p>
          <p className="mt-1 opacity-70">
            La IA mira tu clóset y propone lo que más pintas nuevas te abriría.
          </p>
        </section>
      )}

      {d && (
        <button
          disabled={refresh.isPending || d.closetSize < 3}
          onClick={() => refresh.mutate()}
          className="mt-3 w-full rounded-full bg-arena py-3 text-sm font-medium disabled:opacity-50"
        >
          {refresh.isPending
            ? "Pensando qué te falta… (≈ 20 s)"
            : hasIdeas
              ? "Pedir ideas nuevas a la IA"
              : "Armar mi lista con la IA"}
        </button>
      )}
      {d && d.closetSize < 3 && (
        <p className="mt-1 text-xs opacity-60">Primero sube y etiqueta al menos 3 prendas.</p>
      )}
      {refresh.isError && (
        <p role="alert" className="mt-2 text-sm text-terracota">
          {refresh.error.message}
        </p>
      )}

      {d?.months.map((m, i) =>
        m.items.length === 0 && !hasIdeas ? null : (
          <section key={m.month} className="mt-7">
            <div className="flex items-baseline justify-between">
              <h2 className="font-medium">
                {i === 0 ? "Este mes" : monthName(m.month)}
                {i === 0 && <span className="font-normal opacity-60"> · {monthName(m.month)}</span>}
              </h2>
              <span className="text-xs opacity-60">
                {cop(m.totalCop)} de {cop(m.availableCop)}
              </span>
            </div>
            {m.items.length === 0 ? (
              <p className="mt-2 text-sm opacity-60">
                {m.availableCop === 0
                  ? "Ya usaste el presupuesto de este mes."
                  : "Nada que quepa este mes."}
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {m.items.map((it) => (
                  <Idea key={it.id} it={it} />
                ))}
              </ul>
            )}
          </section>
        ),
      )}

      {d && d.apart.length > 0 && (
        <section className="mt-7">
          <h2 className="font-medium">Aparte</h2>
          <ul className="mt-2 space-y-2">
            {d.apart.map((it) => (
              <Idea key={it.id} it={it} note={APART[it.reason]} />
            ))}
          </ul>
        </section>
      )}

      {d && d.bought.length > 0 && (
        <section className="mt-7">
          <h2 className="font-medium">Compradas</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {d.bought.map((b) => (
              <BoughtRow key={b.id} b={b} />
            ))}
          </ul>
          <p className="mt-2 text-xs opacity-60">
            Cuando te llegue, súbela a tu clóset para que cuente en tus pintas.
          </p>
        </section>
      )}

      {checks.data && checks.data.checks.length > 0 && (
        <section className="mt-7">
          <h2 className="font-medium">Lo que consultaste</h2>
          <ul className="mt-2 space-y-2">
            {checks.data.checks.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/shopping/check/${c.id}`}
                  className="flex items-center gap-3 rounded-2xl bg-arena p-2 text-sm"
                >
                  <span className="h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-hueso">
                    {c.photoUrl && (
                      <img
                        crossOrigin="anonymous"
                        src={c.photoUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.description ?? "Prenda"}</span>
                    <span className="block text-xs opacity-60">
                      {c.decision ? DECISION_SHORT[c.decision] : ""}
                      {c.priceCop != null && ` · ${cop(c.priceCop)}`}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export const DECISION_SHORT = {
  comprar: "Cómprala",
  comprar_en_descuento: "Espera un descuento",
  no_comprar: "No la compres",
} as const;

function Budget({ budget, spent }: { budget: number; spent: number }) {
  const update = useUpdateMe();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(budget));
  const left = Math.max(0, budget - spent);
  return (
    <section className="mt-4 rounded-2xl bg-arena p-4 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span>
          Presupuesto: <strong>{cop(budget)}</strong> al mes
        </span>
        <button onClick={() => setEditing((v) => !v)} className="text-xs underline opacity-70">
          {editing ? "Cancelar" : "Cambiar"}
        </button>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-hueso"
        role="meter"
        aria-label="Gastado este mes"
        aria-valuemin={0}
        aria-valuemax={budget}
        aria-valuenow={Math.min(spent, budget)}
      >
        <div
          className="h-full bg-camel"
          style={{ width: `${budget > 0 ? Math.min(100, (spent / budget) * 100) : 0}%` }}
        />
      </div>
      <p className="mt-1 text-xs opacity-70">
        Este mes llevas {cop(spent)} · te quedan {cop(left)}
      </p>
      {editing && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(value.replace(/\D/g, ""));
            update.mutate(
              { monthlyBudgetCop: n },
              {
                onSuccess: () => {
                  setEditing(false);
                  void queryClient.invalidateQueries({ queryKey: SHOPPING_KEY });
                },
              },
            );
          }}
        >
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode="numeric"
            aria-label="Presupuesto mensual en pesos"
            className="min-w-0 flex-1 rounded-xl bg-hueso px-3 py-2"
          />
          <button
            disabled={update.isPending}
            className="rounded-full bg-carbon px-4 text-hueso disabled:opacity-50"
          >
            Guardar
          </button>
        </form>
      )}
    </section>
  );
}

function impactText(it: ShoppingIdea): string | null {
  const i = it.impact;
  if (!i) return null;
  if (i.newOutfits > 0)
    return `Abre ${i.newOutfits} pinta${i.newOutfits === 1 ? "" : "s"} nueva${i.newOutfits === 1 ? "" : "s"}`;
  if (i.improves > 0) return `Complementa ${i.improves} pinta${i.improves === 1 ? "" : "s"}`;
  return "No abre pintas nuevas con tu clóset de hoy";
}

function Idea({ it, note }: { it: ShoppingIdea & { capCop?: number | null }; note?: string }) {
  const update = useUpdateIdea();
  const del = useDeleteIdea();
  const [buying, setBuying] = useState(false);
  const [paid, setPaid] = useState(String(it.priceMaxCop ?? it.priceMinCop ?? ""));
  const codes = Object.values(it.impact?.combinesWith ?? {}).flat();
  return (
    <li className="rounded-2xl bg-arena p-3 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium">{it.description}</p>
        <span className="shrink-0 text-xs opacity-70">{priceRange(it)}</span>
      </div>
      <p className="mt-0.5 text-xs opacity-60">
        {CATEGORY_LABELS[it.category]}
        {it.stores.length > 0 && ` · ${it.stores.join(", ")}`}
        {it.source === "FILTER" && " · desde ¿Lo compro?"}
      </p>
      <p className="mt-1.5 text-xs font-medium">{impactText(it)}</p>
      {codes.length > 0 && (
        <p className="mt-0.5 text-xs opacity-70">
          Combina con {codes.slice(0, 10).join(", ")}
          {codes.length > 10 ? "…" : ""}
        </p>
      )}
      {it.why && <p className="mt-1 text-xs opacity-80">{it.why}</p>}
      {it.capCop != null && (
        <p className="mt-1 text-xs font-medium">
          Búscalo hasta {cop(it.capCop)} (en descuento o en otra tienda)
        </p>
      )}
      {note && <p className="mt-1 text-xs text-terracota">{note}</p>}
      {buying ? (
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(paid.replace(/\D/g, ""));
            update.mutate({ id: it.id, status: "BOUGHT", pricePaidCop: n > 0 ? n : null });
          }}
        >
          <label className="flex min-w-0 flex-1 items-center gap-1 text-xs">
            Pagué
            <input
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
              inputMode="numeric"
              aria-label="Cuánto pagaste"
              className="min-w-0 flex-1 rounded-xl bg-hueso px-2 py-1.5"
            />
          </label>
          <button
            disabled={update.isPending}
            className="rounded-full bg-carbon px-3 py-1.5 text-xs text-hueso"
          >
            Listo
          </button>
        </form>
      ) : (
        <div className="mt-2 flex gap-3 text-xs">
          <button onClick={() => setBuying(true)} className="font-medium underline">
            Lo compré
          </button>
          <button
            disabled={update.isPending || del.isPending}
            onClick={() =>
              it.source === "FILTER"
                ? del.mutate(it.id)
                : update.mutate({ id: it.id, status: "DISCARDED" })
            }
            className="underline opacity-60"
          >
            No me interesa
          </button>
        </div>
      )}
    </li>
  );
}

function BoughtRow({ b }: { b: ShoppingIdea }) {
  const update = useUpdateIdea();
  return (
    <li className="flex items-baseline justify-between gap-2 rounded-xl bg-arena/60 px-3 py-2">
      <span className="min-w-0 truncate">✓ {b.description}</span>
      <span className="flex shrink-0 items-baseline gap-2 text-xs">
        {b.pricePaidCop != null && <span className="opacity-70">{cop(b.pricePaidCop)}</span>}
        <button
          disabled={update.isPending}
          onClick={() => update.mutate({ id: b.id, status: "SUGGESTED" })}
          className="underline opacity-60"
        >
          Deshacer
        </button>
      </span>
    </li>
  );
}

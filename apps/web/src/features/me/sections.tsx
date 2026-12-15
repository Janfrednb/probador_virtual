import { useState, type ReactNode } from "react";
import {
  OCCASIONS,
  OCCASION_LABELS,
  RULE_EXAMPLES,
  STORE_SUGGESTIONS,
  STYLE_SUGGESTIONS,
} from "@pv/shared";
import type { Draft } from "./me.ts";

/**
 * Bloques del formulario de "mis datos". Los usa el onboarding (un bloque por paso)
 * y la pantalla de edición (todos juntos).
 */
interface SectionProps {
  draft: Draft;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
}

const input =
  "w-full rounded-xl bg-arena px-3 py-3 text-base focus:ring-2 focus:ring-camel focus:outline-none";

export function BasicsSection({ draft, set }: SectionProps) {
  const budget = draft.monthlyBudgetCop.replace(/\D/g, "");
  return (
    <div className="space-y-4">
      <Field label="¿Cómo te llamamos?">
        <input
          className={input}
          value={draft.displayName}
          onChange={(e) => set("displayName", e.target.value)}
          maxLength={60}
          autoComplete="given-name"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Estatura (cm)">
          <input
            className={input}
            inputMode="numeric"
            placeholder="175"
            value={draft.heightCm}
            onChange={(e) => set("heightCm", e.target.value.replace(/\D/g, "").slice(0, 3))}
          />
        </Field>
        <Field label="Ciudad">
          <input
            className={input}
            value={draft.city}
            onChange={(e) => set("city", e.target.value)}
            maxLength={80}
            autoComplete="address-level2"
          />
        </Field>
      </div>
      <div>
        <p className="mb-1 text-xs opacity-60">Tallas</p>
        <div className="grid grid-cols-3 gap-3">
          {(
            [
              ["top", "Camisa", "M"],
              ["bottom", "Pantalón", "32"],
              ["shoes", "Zapatos", "41"],
            ] as const
          ).map(([k, label, ph]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-[11px] opacity-50">{label}</span>
              <input
                className={`${input} text-center uppercase`}
                placeholder={ph}
                maxLength={10}
                value={draft.sizes[k]}
                onChange={(e) => set("sizes", { ...draft.sizes, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
      </div>
      <Field
        label="Presupuesto mensual para ropa (COP)"
        hint="Las compras sugeridas nunca lo superan."
      >
        <input
          className={input}
          inputMode="numeric"
          value={budget ? Number(budget).toLocaleString("es-CO") : ""}
          placeholder="100.000"
          onChange={(e) => set("monthlyBudgetCop", e.target.value.replace(/\D/g, "").slice(0, 8))}
        />
      </Field>
    </div>
  );
}

export function WeekSection({ draft, set }: SectionProps) {
  const total = Object.values(draft.weeklyOccasions).reduce((a, b) => a + b, 0);
  return (
    <div>
      <p className="text-sm opacity-70">
        ¿Cuántos días a la semana tienes cada tipo de plan? Una aproximación basta.
      </p>
      <ul className="mt-4 divide-y divide-arena rounded-2xl bg-white/50">
        {OCCASIONS.map((o) => {
          const n = draft.weeklyOccasions[o];
          const change = (d: number) =>
            set("weeklyOccasions", {
              ...draft.weeklyOccasions,
              [o]: Math.min(7, Math.max(0, n + d)),
            });
          return (
            <li key={o} className="flex items-center justify-between px-4 py-2.5">
              <span className="text-sm">{OCCASION_LABELS[o]}</span>
              <div className="flex items-center gap-3">
                <StepButton
                  onClick={() => change(-1)}
                  disabled={n === 0}
                  label={`Menos ${OCCASION_LABELS[o]}`}
                >
                  −
                </StepButton>
                <span
                  className={`w-4 text-center text-base tabular-nums ${n ? "font-semibold" : "opacity-40"}`}
                >
                  {n}
                </span>
                <StepButton
                  onClick={() => change(1)}
                  disabled={n === 7}
                  label={`Más ${OCCASION_LABELS[o]}`}
                >
                  +
                </StepButton>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-right text-xs opacity-50">{total} planes por semana</p>
    </div>
  );
}

export function TastesSection({ draft, set }: SectionProps) {
  return (
    <div className="space-y-6">
      <ChipPicker
        label="Te gusta"
        suggestions={STYLE_SUGGESTIONS}
        value={draft.stylesLiked}
        onChange={(v) => set("stylesLiked", v)}
        blocked={draft.stylesDisliked}
        tone="on"
      />
      <ChipPicker
        label="No te gusta"
        suggestions={STYLE_SUGGESTIONS}
        value={draft.stylesDisliked}
        onChange={(v) => set("stylesDisliked", v)}
        blocked={draft.stylesLiked}
        tone="off"
      />
      <ChipPicker
        label="Tiendas donde compras"
        suggestions={STORE_SUGGESTIONS}
        value={draft.preferredStores}
        onChange={(v) => set("preferredStores", v)}
        tone="on"
        normalCase
      />
    </div>
  );
}

export function RulesSection({ draft, set }: SectionProps) {
  return (
    <div className="space-y-6">
      <ListEditor
        label="Reglas que ya usas"
        hint="En tus palabras. Toca un ejemplo para agregarlo y edítalo si quieres."
        examples={RULE_EXAMPLES}
        value={draft.declaredRules}
        onChange={(v) => set("declaredRules", v)}
        placeholder="Ej.: nunca camisa por dentro con jean"
        maxLen={200}
      />
      <ListEditor
        label="Referencias"
        hint="Personas, cuentas o enlaces cuyo estilo te gusta."
        value={draft.references}
        onChange={(v) => set("references", v)}
        placeholder="Ej.: @cuenta, o un enlace de Pinterest"
        maxLen={300}
      />
    </div>
  );
}

// ───────── piezas ─────────

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs opacity-60">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs opacity-50">{hint}</span>}
    </label>
  );
}

function StepButton(props: {
  onClick: () => void;
  disabled: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      aria-label={props.label}
      className="grid h-9 w-9 place-items-center rounded-full bg-arena text-lg disabled:opacity-30"
    >
      {props.children}
    </button>
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function ChipPicker(props: {
  label: string;
  suggestions: readonly string[];
  value: string[];
  onChange: (v: string[]) => void;
  /** Opciones ya elegidas en la lista contraria (gusta / no gusta): se ocultan. */
  blocked?: string[];
  tone: "on" | "off";
  normalCase?: boolean;
}) {
  const [custom, setCustom] = useState("");
  const has = (s: string) => props.value.some((v) => same(v, s));
  const toggle = (s: string) =>
    props.onChange(has(s) ? props.value.filter((v) => !same(v, s)) : [...props.value, s]);
  const extra = props.value.filter((v) => !props.suggestions.some((s) => same(s, v)));
  const shown = [
    ...props.suggestions.filter((s) => !props.blocked?.some((b) => same(b, s))),
    ...extra,
  ];
  const add = () => {
    const v = custom.trim();
    if (v && !has(v)) props.onChange([...props.value, v]);
    setCustom("");
  };
  const onCls = props.tone === "on" ? "bg-oliva text-hueso" : "bg-terracota text-hueso";

  return (
    <div>
      <p className="mb-2 text-xs font-semibold tracking-wide uppercase opacity-60">{props.label}</p>
      <div className="flex flex-wrap gap-2">
        {shown.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={has(s)}
            onClick={() => toggle(s)}
            className={`rounded-full px-3 py-1.5 text-sm ${props.normalCase ? "" : "first-letter:uppercase"} ${has(s) ? onCls : "bg-arena"}`}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          className="min-w-0 flex-1 rounded-full bg-arena px-3 py-1.5 text-sm focus:ring-2 focus:ring-camel focus:outline-none"
          placeholder="Otro…"
          value={custom}
          maxLength={80}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        {custom.trim() && (
          <button
            type="button"
            onClick={add}
            className="rounded-full bg-carbon px-3 text-sm text-hueso"
          >
            Agregar
          </button>
        )}
      </div>
    </div>
  );
}

function ListEditor(props: {
  label: string;
  hint: string;
  examples?: readonly string[];
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  maxLen: number;
}) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const v = raw.trim();
    if (v && !props.value.some((x) => same(x, v)) && props.value.length < 20)
      props.onChange([...props.value, v]);
  };
  const unusedExamples = props.examples?.filter((e) => !props.value.some((v) => same(v, e))) ?? [];

  return (
    <div>
      <p className="text-xs font-semibold tracking-wide uppercase opacity-60">{props.label}</p>
      <p className="mt-0.5 mb-2 text-xs opacity-50">{props.hint}</p>
      {props.value.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {props.value.map((v, i) => (
            <li
              key={`${i}-${v}`}
              className="flex items-start gap-2 rounded-xl bg-white/60 px-3 py-2 text-sm"
            >
              <span className="flex-1 break-words">{v}</span>
              <button
                type="button"
                aria-label={`Quitar ${v}`}
                onClick={() => props.onChange(props.value.filter((_, k) => k !== i))}
                className="shrink-0 opacity-50"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add(text);
          setText("");
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-xl bg-arena px-3 py-2.5 text-sm focus:ring-2 focus:ring-camel focus:outline-none"
          placeholder={props.placeholder}
          maxLength={props.maxLen}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="rounded-xl bg-carbon px-3 text-sm text-hueso disabled:opacity-30"
        >
          Agregar
        </button>
      </form>
      {unusedExamples.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {unusedExamples.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => add(e)}
              className="rounded-full border border-arena px-2.5 py-1 text-xs opacity-80"
            >
              + {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

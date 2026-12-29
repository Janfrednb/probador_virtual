import { useMemo, useState, type ReactNode } from "react";
import { SwipeLearning } from "../probador/SwipeLearning.tsx";
import { Link } from "react-router";
import {
  CONTRASTS,
  CONTRAST_LABELS,
  PALETTE_SUGGESTIONS,
  RULE_TYPES,
  RULE_TYPE_INFO,
  SUBTONES,
  SUBTONE_LABELS,
  type RuleType,
} from "@pv/shared";
import { useMe } from "../me/me.ts";
import { AiProfilePanel } from "./AiProfilePanel.tsx";
import { TryOnSettingsCard } from "../tryon/TryOnSettingsCard.tsx";
import {
  useDeleteStyleProfile,
  useSaveStyleProfile,
  useStyleProfile,
  type StyleProfile,
} from "./style.ts";

type Rule = {
  id?: string;
  tipo: RuleType;
  params: { clave: string; valor: string }[];
  texto: string;
  activa: boolean;
};

interface Draft {
  targetStyle: string;
  priorities: [string, string, string];
  palette: StyleProfile["palette"];
  avoid: StyleProfile["avoid"];
  subtone: StyleProfile["subtone"];
  contrast: StyleProfile["contrast"];
  rules: Rule[];
}

const EMPTY: Draft = {
  targetStyle: "",
  priorities: ["", "", ""],
  palette: [],
  avoid: [],
  subtone: null,
  contrast: null,
  rules: [],
};

function draftFrom(p: StyleProfile | null): Draft {
  if (!p) return EMPTY;
  const pr = [...p.priorities, "", "", ""].slice(0, 3) as Draft["priorities"];
  return {
    targetStyle: p.targetStyle,
    priorities: pr,
    palette: p.palette,
    avoid: p.avoid,
    subtone: p.subtone,
    contrast: p.contrast,
    rules: p.rules,
  };
}

/** Mi estilo: perfil editable a mano (1.9) y propuesto por la IA desde tus fotos (2.8/2.9). */
export function StylePage() {
  const profile = useStyleProfile();
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/me" className="text-sm opacity-60">
        ← Mis datos
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mi estilo</h1>
      <p className="mt-1 text-sm opacity-60">
        Tu guía para armar outfits y decidir compras. La IA te propone una a partir de tus fotos y
        aquí la editas como quieras.
      </p>
      {profile.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : profile.isError ? (
        <p className="mt-6 text-sm text-terracota">No se pudo cargar tu perfil.</p>
      ) : (
        <>
          <AiProfilePanel profile={profile.data} />
          <TryOnSettingsCard />
          <Link
            to="/favorites"
            className="mt-3 flex items-center justify-between rounded-2xl bg-arena px-4 py-3"
          >
            <span>
              <span className="block text-sm font-medium">Inspiración</span>
              <span className="block text-xs opacity-70">
                Pintas de Pinterest, redes o tuyas: la IA aprende tu gusto
              </span>
            </span>
            <span aria-hidden>→</span>
          </Link>
          <SwipeLearning />
          <Editor key={profile.data?.updatedAt ?? "nuevo"} profile={profile.data} />
        </>
      )}
    </main>
  );
}

function Editor({ profile }: { profile: StyleProfile | null }) {
  const initial = useMemo(() => draftFrom(profile), [profile]);
  const [d, setD] = useState<Draft>(initial);
  const save = useSaveStyleProfile();
  const del = useDeleteStyleProfile();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const me = useMe();
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  // Reglas que escribiste en el onboarding y aún no están aquí.
  const pendingDeclared = (me.data?.declaredRules ?? []).filter(
    (t) => !d.rules.some((r) => r.texto.toLowerCase() === t.toLowerCase()),
  );

  return (
    <>
      <Section title="Estilo objetivo" hint="Una frase que lo resuma.">
        <textarea
          className={`${input} min-h-20`}
          maxLength={300}
          placeholder="Urbano minimalista con toque old money: capas boxy en tierras y neutros, pantalón recto, tenis limpios."
          value={d.targetStyle}
          onChange={(e) => set("targetStyle", e.target.value)}
        />
      </Section>

      <Section title="Prioridades" hint="Las 3 cosas en las que te vas a enfocar ahora.">
        <ol className="space-y-2">
          {d.priorities.map((p, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="w-4 text-sm font-semibold opacity-50">{i + 1}</span>
              <input
                className={input}
                maxLength={160}
                value={p}
                placeholder={
                  [
                    "Ajustar el largo de los pantalones",
                    "Sumar una sobrecamisa neutra",
                    "Menos estampados grandes",
                  ][i]
                }
                onChange={(e) =>
                  set(
                    "priorities",
                    d.priorities.map((x, k) =>
                      k === i ? e.target.value : x,
                    ) as Draft["priorities"],
                  )
                }
              />
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Tu paleta" hint="Colores que te favorecen y para qué prendas.">
        <ColorList
          kind="uso"
          items={d.palette}
          onChange={(v) => set("palette", v as Draft["palette"])}
          max={16}
          suggestions
        />
      </Section>

      <Section
        title="Evitar cerca de la cara"
        hint="Colores que no te van en camisas, cuellos o gorras."
      >
        <ColorList
          kind="motivo"
          items={d.avoid}
          onChange={(v) => set("avoid", v as Draft["avoid"])}
          max={8}
        />
      </Section>

      <Section
        title="Tu color"
        hint="Opcional. La IA lo estimará con tus fotos; si ya lo sabes, ponlo."
      >
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs opacity-60">Subtono</span>
            <select
              className={input}
              value={d.subtone ?? ""}
              onChange={(e) => set("subtone", (e.target.value || null) as Draft["subtone"])}
            >
              <option value="">No sé</option>
              {SUBTONES.map((s) => (
                <option key={s} value={s}>
                  {SUBTONE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs opacity-60">Contraste</span>
            <select
              className={input}
              value={d.contrast ?? ""}
              onChange={(e) => set("contrast", (e.target.value || null) as Draft["contrast"])}
            >
              <option value="">No sé</option>
              {CONTRASTS.map((s) => (
                <option key={s} value={s}>
                  {CONTRAST_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Section>

      <Section
        title="Reglas"
        hint="Se usan para armar y evaluar outfits. Puedes pausarlas sin borrarlas."
      >
        {pendingDeclared.length > 0 && (
          <button
            type="button"
            onClick={() =>
              set("rules", [
                ...d.rules,
                ...pendingDeclared.map((texto): Rule => ({
                  tipo: "otra",
                  params: [],
                  texto,
                  activa: true,
                })),
              ])
            }
            className="mb-3 w-full rounded-xl border border-dashed border-camel px-3 py-2.5 text-left text-sm"
          >
            + Agregar{" "}
            {pendingDeclared.length === 1 ? "la regla" : `las ${pendingDeclared.length} reglas`} que
            escribiste al empezar
          </button>
        )}
        <RulesEditor rules={d.rules} onChange={(r) => set("rules", r)} />
      </Section>

      {save.isError && (
        <p className="mt-4 text-sm text-terracota">No se pudo guardar: {save.error.message}</p>
      )}

      {profile && (
        <div className="mt-10 text-center text-sm">
          {confirmDelete ? (
            <p>
              ¿Borrar todo tu perfil de estilo?{" "}
              <button className="underline" onClick={() => setConfirmDelete(false)}>
                No
              </button>{" "}
              ·{" "}
              <button
                className="font-semibold text-terracota underline"
                onClick={() => del.mutate()}
                disabled={del.isPending}
              >
                Sí, borrar
              </button>
            </p>
          ) : (
            <button
              className="text-terracota underline opacity-80"
              onClick={() => setConfirmDelete(true)}
            >
              Borrar perfil de estilo
            </button>
          )}
        </div>
      )}

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        <button
          type="button"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate({ ...d, priorities: d.priorities.filter((p) => p.trim()) })}
          className="w-full rounded-full bg-carbon py-3.5 text-sm font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {save.isPending
            ? "Guardando…"
            : dirty
              ? profile
                ? "Guardar cambios"
                : "Crear mi perfil"
              : profile
                ? "Guardado ✓"
                : "Llena algo para empezar"}
        </button>
      </div>
    </>
  );
}

// ───────── colores ─────────

type ColorItem = { nombre: string; hex: string; uso?: string; motivo?: string };

function ColorList(props: {
  kind: "uso" | "motivo";
  items: ColorItem[];
  onChange: (v: ColorItem[]) => void;
  max: number;
  suggestions?: boolean;
}) {
  const [hex, setHex] = useState("#C19A6B");
  const [nombre, setNombre] = useState("");
  const full = props.items.length >= props.max;
  const has = (n: string) => props.items.some((c) => c.nombre.toLowerCase() === n.toLowerCase());
  const add = (c: { nombre: string; hex: string }) => {
    if (!c.nombre.trim() || has(c.nombre) || full) return;
    props.onChange([
      ...props.items,
      { nombre: c.nombre.trim(), hex: c.hex.toUpperCase(), [props.kind]: "" },
    ]);
  };
  const update = (i: number, patch: Partial<ColorItem>) =>
    props.onChange(props.items.map((c, k) => (k === i ? { ...c, ...patch } : c)));

  return (
    <div>
      {props.items.length > 0 && (
        <ul className="mb-3 space-y-2">
          {props.items.map((c, i) => (
            <li
              key={`${c.nombre}-${i}`}
              className="flex items-center gap-2 rounded-xl bg-white/60 p-2"
            >
              <label
                className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-black/10"
                style={{ background: c.hex }}
              >
                <input
                  type="color"
                  value={c.hex}
                  onChange={(e) => update(i, { hex: e.target.value.toUpperCase() })}
                  className="absolute inset-0 opacity-0"
                  aria-label={`Color de ${c.nombre}`}
                />
              </label>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium first-letter:uppercase">{c.nombre}</p>
                <input
                  className="w-full bg-transparent text-xs opacity-70 placeholder:opacity-60 focus:outline-none"
                  maxLength={160}
                  placeholder={
                    props.kind === "uso"
                      ? "Para qué: chaquetas, pantalones…"
                      : "Por qué: me apaga la cara…"
                  }
                  value={c[props.kind] ?? ""}
                  onChange={(e) => update(i, { [props.kind]: e.target.value })}
                />
              </div>
              <button
                type="button"
                aria-label={`Quitar ${c.nombre}`}
                className="px-1 opacity-50"
                onClick={() => props.onChange(props.items.filter((_, k) => k !== i))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <>
          <div className="flex gap-2">
            <label
              className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full border border-black/10"
              style={{ background: hex }}
            >
              <input
                type="color"
                value={hex}
                onChange={(e) => setHex(e.target.value)}
                className="absolute inset-0 opacity-0"
                aria-label="Elegir color"
              />
            </label>
            <input
              className={`${input} py-2`}
              placeholder="Nombre: azul petróleo"
              maxLength={40}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add({ nombre, hex });
                  setNombre("");
                }
              }}
            />
            <button
              type="button"
              disabled={!nombre.trim()}
              onClick={() => {
                add({ nombre, hex });
                setNombre("");
              }}
              className="rounded-xl bg-carbon px-3 text-sm text-hueso disabled:opacity-30"
            >
              Agregar
            </button>
          </div>
          {props.suggestions && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PALETTE_SUGGESTIONS.filter((s) => !has(s.nombre)).map((s) => (
                <button
                  key={s.nombre}
                  type="button"
                  onClick={() => add(s)}
                  className="flex items-center gap-1.5 rounded-full bg-arena py-1 pr-2.5 pl-1 text-xs"
                >
                  <span
                    className="h-4 w-4 rounded-full border border-black/10"
                    style={{ background: s.hex }}
                  />
                  {s.nombre}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ───────── reglas ─────────

function RulesEditor({ rules, onChange }: { rules: Rule[]; onChange: (r: Rule[]) => void }) {
  const [editing, setEditing] = useState<number | "new">();
  const replace = (i: number, r: Rule) => onChange(rules.map((x, k) => (k === i ? r : x)));

  return (
    <div>
      {rules.length === 0 && editing === undefined && (
        <p className="mb-3 text-sm opacity-50">Aún no tienes reglas.</p>
      )}
      <ul className="space-y-2">
        {rules.map((r, i) =>
          editing === i ? (
            <li key={r.id ?? i}>
              <RuleForm
                initial={r}
                onCancel={() => setEditing(undefined)}
                onSave={(nr) => (replace(i, nr), setEditing(undefined))}
              />
            </li>
          ) : (
            <li
              key={r.id ?? i}
              className={`rounded-xl bg-white/60 p-3 ${r.activa ? "" : "opacity-50"}`}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold tracking-wide text-camel uppercase">
                    {RULE_TYPE_INFO[r.tipo].label}
                  </p>
                  <p className="mt-0.5 text-sm">{r.texto}</p>
                  {r.params.length > 0 && (
                    <p className="mt-1 text-xs opacity-60">
                      {r.params.map((p) => `${p.clave}: ${p.valor}`).join(" · ")}
                    </p>
                  )}
                </div>
                <Switch
                  on={r.activa}
                  label={r.activa ? "Pausar regla" : "Activar regla"}
                  onClick={() => replace(i, { ...r, activa: !r.activa })}
                />
              </div>
              <div className="mt-2 flex gap-4 text-xs">
                <button className="underline" onClick={() => setEditing(i)}>
                  Editar
                </button>
                <button
                  className="text-terracota underline"
                  onClick={() => onChange(rules.filter((_, k) => k !== i))}
                >
                  Borrar
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <div className="mt-2">
          <RuleForm
            onCancel={() => setEditing(undefined)}
            onSave={(r) => (onChange([...rules, r]), setEditing(undefined))}
          />
        </div>
      ) : (
        rules.length < 20 && (
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="mt-3 w-full rounded-xl bg-arena py-2.5 text-sm"
          >
            + Nueva regla
          </button>
        )
      )}
    </div>
  );
}

function RuleForm(props: { initial?: Rule; onSave: (r: Rule) => void; onCancel: () => void }) {
  const [tipo, setTipo] = useState<RuleType>(props.initial?.tipo ?? "otra");
  const [texto, setTexto] = useState(props.initial?.texto ?? "");
  const info = RULE_TYPE_INFO[tipo];
  const [param, setParam] = useState(
    props.initial?.params.find((p) => p.clave === info.param?.clave)?.valor ?? "",
  );

  return (
    <div className="space-y-2 rounded-xl border border-camel/50 bg-white/60 p-3">
      <select className={input} value={tipo} onChange={(e) => setTipo(e.target.value as RuleType)}>
        {RULE_TYPES.map((t) => (
          <option key={t} value={t}>
            {RULE_TYPE_INFO[t].label}
          </option>
        ))}
      </select>
      {info.param && (
        <input
          className={input}
          maxLength={80}
          placeholder={`${info.param.label}: ${info.param.ejemplo}`}
          value={param}
          onChange={(e) => setParam(e.target.value)}
        />
      )}
      <textarea
        className={`${input} min-h-16`}
        maxLength={200}
        placeholder={`Ej.: ${info.ejemplo}`}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      <div className="flex justify-end gap-3 text-sm">
        <button type="button" onClick={props.onCancel} className="px-2 py-1.5 underline opacity-70">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!texto.trim()}
          onClick={() =>
            props.onSave({
              id: props.initial?.id,
              tipo,
              texto: texto.trim(),
              params:
                info.param && param.trim()
                  ? [{ clave: info.param.clave, valor: param.trim() }]
                  : [],
              activa: props.initial?.activa ?? true,
            })
          }
          className="rounded-full bg-carbon px-4 py-1.5 text-hueso disabled:opacity-30"
        >
          Listo
        </button>
      </div>
    </div>
  );
}

// ───────── piezas ─────────

const input =
  "w-full rounded-xl bg-arena px-3 py-2.5 text-sm focus:ring-2 focus:ring-camel focus:outline-none";

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mb-3 text-xs opacity-60">{hint}</p>
      {children}
    </section>
  );
}

function Switch({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-oliva" : "bg-black/20"}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`}
      />
    </button>
  );
}

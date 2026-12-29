import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import type { CardGarment } from "../probador/matches.ts";
import {
  useApplyAction,
  useChat,
  useClearChat,
  usePatchPrefs,
  useSaveChatOutfit,
  useSendMessage,
  type ChatMessage,
  type ChatPrefs,
} from "./chat.ts";

const SUGGESTIONS = [
  "Me sale la misma prenda en muchas pintas",
  "No me gusta cómo combinas los colores",
  "Dame 3 pintas para una salida este fin de semana",
  "¿Qué prenda de mi clóset estoy desaprovechando?",
];

/**
 * Hablar con el asesor: comentar lo que no gusta, pedir ideas. Las pintas que propone se pueden
 * guardar y los cambios (recordar algo, no combinar dos prendas, más variedad) se aplican con
 * un toque.
 */
export function ChatPage() {
  const chat = useChat();
  const send = useSendMessage();
  const clear = useClearChat();
  const [params, setParams] = useSearchParams();
  // Desde el probador: "Comentar esta pinta" trae la pinta de la que se habla.
  const [outfitId, setOutfitId] = useState(params.get("outfit") ?? undefined);
  const [text, setText] = useState("");
  const [showPrefs, setShowPrefs] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const messages = chat.data?.messages ?? [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, send.isPending]);

  const submit = (e?: FormEvent, value = text) => {
    e?.preventDefault();
    const t = value.trim();
    if (!t || send.isPending) return;
    send.mutate(
      { text: t, ...(outfitId ? { outfitId } : {}) },
      {
        onSuccess: () => {
          setText("");
          setOutfitId(undefined);
          if (params.get("outfit")) setParams({}, { replace: true });
        },
      },
    );
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-6">
      <div className="flex items-baseline justify-between">
        <Link to="/closet" className="text-sm opacity-60">
          ← Mi clóset
        </Link>
        <button onClick={() => setShowPrefs((v) => !v)} className="text-sm underline opacity-70">
          Lo que recuerda
        </button>
      </div>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Tu asesor</h1>
      <p className="mt-1 text-sm opacity-60">
        Cuéntale qué no te gusta o pídele ideas. Conoce tu clóset, el probador y tu semana.
      </p>

      {showPrefs && chat.data && <Prefs prefs={chat.data.prefs} />}

      <div className="mt-4 flex-1 space-y-3 pb-4" aria-live="polite">
        {chat.isPending && <p className="text-sm opacity-60">Cargando…</p>}
        {!chat.isPending && messages.length === 0 && (
          <div className="space-y-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => submit(undefined, s)}
                className="block w-full rounded-2xl bg-arena px-4 py-3 text-left text-sm"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {send.isPending && (
          <p role="status" className="animate-pulse text-sm opacity-70">
            Pensando…
          </p>
        )}
        {send.isError && (
          <p role="alert" className="text-sm text-terracota">
            {send.error.message}
          </p>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={submit}
        className="sticky bottom-0 -mx-5 border-t border-arena bg-hueso px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        {outfitId && (
          <p className="mb-2 flex items-center justify-between rounded-xl bg-arena px-3 py-1.5 text-xs">
            Hablando de la pinta del probador
            <button type="button" onClick={() => setOutfitId(undefined)} className="underline">
              quitar
            </button>
          </p>
        )}
        <div className="flex gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            maxLength={1000}
            placeholder="Escribe aquí…"
            aria-label="Mensaje para el asesor"
            className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl bg-arena px-4 py-2.5 text-sm"
          />
          <button
            disabled={send.isPending || !text.trim()}
            className="rounded-full bg-carbon px-4 text-sm font-medium text-hueso disabled:opacity-40"
          >
            Enviar
          </button>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => clear.mutate()}
            className="mt-2 text-xs underline opacity-50"
          >
            Borrar conversación
          </button>
        )}
      </form>
    </main>
  );
}

function Message({ m }: { m: ChatMessage }) {
  const apply = useApplyAction();
  const save = useSaveChatOutfit();
  if (m.role === "user")
    return (
      <div className="ml-10 rounded-2xl rounded-br-md bg-carbon px-4 py-2.5 text-sm whitespace-pre-line text-hueso">
        {m.text}
      </div>
    );
  return (
    <div className="mr-6 space-y-2">
      <div className="rounded-2xl rounded-bl-md bg-arena px-4 py-2.5 text-sm whitespace-pre-line">
        {m.text}
      </div>
      {m.outfits.map((o) => (
        <div key={o.index} className="rounded-2xl bg-white/60 p-2.5">
          <Strip garments={o.garments} />
          <p className="mt-1.5 text-sm font-medium">{o.name}</p>
          <p className="text-xs opacity-70">{o.why}</p>
          <button
            disabled={o.saved || save.isPending}
            onClick={() => save.mutate({ id: m.id, index: o.index })}
            className="mt-1.5 text-xs font-medium underline disabled:no-underline disabled:opacity-60"
          >
            {o.saved ? "Guardada ♥" : "Guardar esta pinta"}
          </button>
        </div>
      ))}
      {m.actions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {m.actions.map((a) => (
            <button
              key={a.index}
              disabled={a.applied || apply.isPending}
              onClick={() => apply.mutate({ id: m.id, index: a.index })}
              className={`rounded-full px-3 py-1.5 text-xs ${a.applied ? "bg-oliva/20" : "bg-carbon text-hueso"}`}
            >
              {a.applied ? `✓ ${a.label}` : `Aplicar: ${a.label}`}
            </button>
          ))}
        </div>
      )}
      {apply.isSuccess && (
        <p className="text-xs opacity-60">Listo. El probador se rearma con esto.</p>
      )}
    </div>
  );
}

function Strip({ garments }: { garments: CardGarment[] }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto">
      {garments.map((g) => {
        const src = g.cutoutUrl ?? g.thumbUrl;
        return (
          <Link
            key={g.id}
            to={`/closet/g/${g.id}`}
            className="relative h-20 w-15 shrink-0 overflow-hidden rounded-lg bg-hueso"
          >
            {src && (
              <img
                crossOrigin="anonymous"
                src={src}
                alt=""
                className={`h-full w-full ${g.cutoutUrl ? "object-contain p-0.5" : "object-cover"}`}
              />
            )}
            <span className="absolute bottom-0.5 left-0.5 rounded-full bg-hueso/85 px-1 text-[9px] font-semibold">
              {g.code}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** Lo que la IA recuerda (se puede quitar) y la variedad del probador. */
function Prefs({ prefs }: { prefs: ChatPrefs }) {
  const patch = usePatchPrefs();
  return (
    <section className="mt-4 rounded-2xl bg-arena p-4 text-sm">
      <h2 className="font-medium">Lo que la IA tiene en cuenta</h2>
      {prefs.notes.length === 0 && prefs.avoidPairs.length === 0 && (
        <p className="mt-1 text-xs opacity-60">
          Nada todavía. Cuando aceptes una sugerencia del chat, aparece aquí.
        </p>
      )}
      <ul className="mt-2 space-y-1">
        {prefs.notes.map((n) => (
          <li key={n.id} className="flex items-start justify-between gap-2">
            <span>{n.text}</span>
            <button
              onClick={() => patch.mutate({ removeNote: n.id })}
              aria-label={`Olvidar: ${n.text}`}
              className="shrink-0 text-xs underline opacity-60"
            >
              Quitar
            </button>
          </li>
        ))}
        {prefs.avoidPairs.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-2">
            <span>No combinar {p.codes.join(" con ")}</span>
            <button
              onClick={() => patch.mutate({ removePair: p.id })}
              className="shrink-0 text-xs underline opacity-60"
            >
              Quitar
            </button>
          </li>
        ))}
      </ul>
      <label className="mt-3 flex items-center justify-between gap-2">
        <span>Una prenda en máximo</span>
        <select
          value={prefs.maxRepeat}
          disabled={patch.isPending}
          onChange={(e) => patch.mutate({ maxRepeat: Number(e.target.value) })}
          className="rounded-xl bg-hueso px-2 py-1"
        >
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n} {n === 1 ? "pinta" : "pintas"} por tanda
            </option>
          ))}
        </select>
      </label>
      <p className="mt-1 text-xs opacity-60">Los zapatos y accesorios no cuentan.</p>
    </section>
  );
}

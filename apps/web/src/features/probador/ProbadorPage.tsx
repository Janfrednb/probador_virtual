import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type PanInfo,
} from "framer-motion";
import {
  MATCH_CLIMATES,
  MATCH_CLIMATE_LABELS,
  MATCH_OCCASION_LABELS,
  OCCASIONS,
  type MatchFilters,
  type SwipeActionInput,
} from "@pv/shared";
import { useRequestTryOn, useTryOn, useTryOnSettings } from "../tryon/tryon.ts";
import {
  loadFilters,
  saveFilters,
  useDeck,
  useFlushSwipesOnline,
  useLiked,
  usePreloadCards,
  useRefreshDeck,
  useSwipe,
  useUndoSwipe,
  type MatchCard,
} from "./matches.ts";

/**
 * Probador (Fase 3, doc 07): pila de pintas armadas con tu clóset. Derecha = me gusta (queda
 * guardada), izquierda = no. Tocar abre el detalle. Lo que votas enseña a la app tus gustos.
 */
export function ProbadorPage() {
  const [filters, setFilters] = useState<MatchFilters>(loadFilters);
  const deck = useDeck(filters);
  const swipe = useSwipe(filters);
  const undo = useUndoSwipe(filters);
  const refresh = useRefreshDeck(filters);
  const liked = useLiked();
  useFlushSwipesOnline();
  const [last, setLast] = useState<{ card: MatchCard; action: SwipeActionInput }>();
  const [detail, setDetail] = useState<MatchCard>();
  const [announce, setAnnounce] = useState("");
  const shownAt = useRef(0); // cuándo apareció la tarjeta de arriba (dwellMs)
  const undoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cards = deck.data?.cards ?? [];
  const top = cards[0];
  usePreloadCards(cards.slice(1), deck.data?.bodyPhotoUrl);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [top?.id]);

  const update = (f: MatchFilters) => {
    setFilters(f);
    saveFilters(f);
    setLast(undefined);
  };

  const vote = useCallback(
    (card: MatchCard, action: SwipeActionInput) => {
      swipe.mutate({ cardId: card.id, action, dwellMs: Date.now() - shownAt.current });
      setLast({ card, action });
      setAnnounce(action === "LIKE" ? "Pinta guardada" : "Descartada");
      clearTimeout(undoTimer.current);
      undoTimer.current = setTimeout(() => setLast(undefined), 5000);
    },
    [swipe],
  );
  const doUndo = useCallback(() => {
    if (!last) return;
    undo.mutate(last.card);
    setLast(undefined);
    setAnnounce("Voto deshecho");
  }, [last, undo]);

  // Botones y teclado: la tarjeta de arriba sale volando (la registra SwipeCard).
  const flyRef = useRef<(dir: 1 | -1) => void>(undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (detail || (e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "ArrowRight") flyRef.current?.(1);
      else if (e.key === "ArrowLeft") flyRef.current?.(-1);
      else if (e.key === " " && top) {
        e.preventDefault();
        setDetail(top);
      } else if (e.key.toLowerCase() === "z") doUndo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, top, doUndo]);

  const status = deck.data?.status;
  const likedCount = liked.data?.outfits.length ?? 0;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-4 pt-5 pb-6">
      <header className="flex items-center justify-between">
        <Link to="/closet" className="text-sm opacity-60">
          ← Mi clóset
        </Link>
        <Link to="/probador/likes" className="text-sm underline opacity-70">
          Me gustaron{likedCount > 0 ? ` (${likedCount})` : ""}
        </Link>
      </header>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Probador</h1>

      <Filters value={filters} onChange={update} />

      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      <div className="relative mt-4 aspect-[3/4] w-full">
        {deck.isPending || (status === "loading" && cards.length === 0) ? (
          <Skeleton text="Armando combinaciones con tu clóset…" />
        ) : deck.isError && cards.length === 0 ? (
          <Empty
            title="No se pudo cargar el probador"
            text="Revisa tu conexión."
            action={{ label: "Reintentar", onClick: () => void deck.refetch() }}
          />
        ) : status === "not_enough" ? (
          <Empty
            title="Faltan prendas"
            text={deck.data?.message ?? ""}
            link={{ to: "/closet", label: "Subir prendas" }}
          />
        ) : cards.length === 0 && status === "refilling" ? (
          <Skeleton text="Armando más combinaciones…" />
        ) : cards.length === 0 && status === "error" ? (
          <Empty
            title="No se pudieron armar pintas"
            text={deck.data?.message ?? "Intenta de nuevo en un rato."}
            action={{
              label: refresh.isPending ? "…" : "Reintentar",
              onClick: () => refresh.mutate(),
            }}
          />
        ) : cards.length === 0 ? (
          <Empty
            title="Ya viste todas las combinaciones"
            text="Con estos filtros no hay más pintas nuevas. Quita un filtro, sube más ropa o busca de nuevo más tarde."
            action={{
              label: refresh.isPending ? "…" : "Buscar de nuevo",
              onClick: () => refresh.mutate(),
            }}
            link={
              likedCount > 0
                ? { to: "/probador/likes", label: "Ver las que me gustaron" }
                : undefined
            }
          />
        ) : (
          cards
            .slice(0, 3)
            .map((c, i) =>
              i === 0 ? (
                <SwipeCard
                  key={c.id}
                  card={c}
                  bodyPhotoUrl={deck.data?.bodyPhotoUrl ?? null}
                  onVote={(a) => vote(c, a)}
                  onTap={() => setDetail(c)}
                  registerFly={(fn) => (flyRef.current = fn)}
                />
              ) : (
                <motion.div
                  key={c.id}
                  className="absolute inset-0"
                  style={{ zIndex: 3 - i }}
                  initial={false}
                  animate={{ scale: 1 - 0.05 * i, y: 10 * i }}
                  transition={{ duration: 0.2 }}
                  aria-hidden
                >
                  <CardFace card={c} bodyPhotoUrl={deck.data?.bodyPhotoUrl ?? null} />
                </motion.div>
              ),
            )
            .reverse()
        )}
      </div>

      {top && (
        <>
          <div className="mt-3 min-h-14">
            <p className="font-medium">{top.name ?? top.garments.map((g) => g.code).join(" + ")}</p>
            {top.explanation && <p className="text-sm opacity-70">{top.explanation}</p>}
          </div>
          <div className="mt-3 flex items-center justify-center gap-6">
            <RoundButton label="No me gusta" onClick={() => flyRef.current?.(-1)} tone="no">
              ✕
            </RoundButton>
            <RoundButton label="Ver detalle" onClick={() => setDetail(top)} tone="info">
              i
            </RoundButton>
            <RoundButton label="Me gusta" onClick={() => flyRef.current?.(1)} tone="yes">
              ♥
            </RoundButton>
          </div>
          {status === "refilling" && cards.length <= 3 && (
            <p className="mt-2 text-center text-xs opacity-50">Armando más combinaciones…</p>
          )}
        </>
      )}

      {!deck.data?.bodyPhotoUrl && top && (
        <p className="mt-4 text-center text-xs opacity-60">
          <Link to="/me/photos" className="underline">
            Tómate la foto de cuerpo entero
          </Link>{" "}
          para verte al lado de cada pinta.
        </p>
      )}

      {last && (
        <div className="fixed inset-x-0 bottom-5 z-30 mx-auto flex w-fit items-center gap-4 rounded-full bg-carbon px-4 py-2.5 text-sm text-hueso shadow-lg">
          <span>{last.action === "LIKE" ? "Guardada en Me gustaron" : "Descartada"}</span>
          <button onClick={doUndo} className="font-semibold underline">
            Deshacer
          </button>
        </div>
      )}

      {detail && <DetailSheet card={detail} onClose={() => setDetail(undefined)} />}
    </main>
  );
}

function Filters({
  value,
  onChange,
}: {
  value: MatchFilters;
  onChange: (f: MatchFilters) => void;
}) {
  const chip = (active: boolean) =>
    `shrink-0 rounded-full px-3 py-1.5 text-xs ${active ? "bg-carbon text-hueso" : "bg-arena"}`;
  return (
    <div
      className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-1"
      role="group"
      aria-label="Filtros"
    >
      {OCCASIONS.map((o) => (
        <button
          key={o}
          aria-pressed={value.occasion === o}
          className={chip(value.occasion === o)}
          onClick={() => onChange({ ...value, occasion: value.occasion === o ? undefined : o })}
        >
          {MATCH_OCCASION_LABELS[o]}
        </button>
      ))}
      <span className="mx-1 w-px shrink-0 bg-carbon/15" />
      {MATCH_CLIMATES.map((c) => (
        <button
          key={c}
          aria-pressed={value.climate === c}
          className={chip(value.climate === c)}
          onClick={() => onChange({ ...value, climate: value.climate === c ? undefined : c })}
        >
          {MATCH_CLIMATE_LABELS[c]}
        </button>
      ))}
      <button
        aria-pressed={!!value.rain}
        className={chip(!!value.rain)}
        onClick={() => onChange({ ...value, rain: !value.rain || undefined })}
      >
        Lluvia
      </button>
      <button
        aria-pressed={!!value.forgotten}
        className={chip(!!value.forgotten)}
        onClick={() => onChange({ ...value, forgotten: !value.forgotten || undefined })}
      >
        No uso hace rato
      </button>
    </div>
  );
}

/** Tarjeta de arriba: se arrastra a los lados; soltar antes del umbral la devuelve al centro. */
function SwipeCard({
  card,
  bodyPhotoUrl,
  onVote,
  onTap,
  registerFly,
}: {
  card: MatchCard;
  bodyPhotoUrl: string | null;
  onVote: (a: SwipeActionInput) => void;
  onTap: () => void;
  registerFly: (fn: (dir: 1 | -1) => void) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 0, 200], [-12, 0, 12]);
  const likeOpacity = useTransform(x, [20, 120], [0, 1]);
  const noOpacity = useTransform(x, [-120, -20], [1, 0]);
  const reduced = useReducedMotion();
  const [opacity, setOpacity] = useState(1);
  const gone = useRef(false);
  const crossed = useRef(false);

  // Sale volando hacia un lado y registra el voto una sola vez (resorte o temporizador).
  const fly = useCallback(
    (dir: 1 | -1) => {
      if (gone.current) return;
      gone.current = true;
      let voted = false;
      const done = () => {
        if (voted) return;
        voted = true;
        onVote(dir === 1 ? "LIKE" : "DISLIKE");
      };
      if (reduced) {
        setOpacity(0);
        setTimeout(done, 150);
        return;
      }
      const width = ref.current?.offsetWidth ?? 360;
      void animate(x, dir * width * 1.5, {
        type: "spring",
        stiffness: 300,
        damping: 30,
        onComplete: done,
      });
      setTimeout(done, 400); // por si la animación no termina (pestaña en segundo plano)
    },
    [onVote, reduced, x],
  );
  // Ojo: sin "return": lo que devuelve un efecto es su limpieza y React lo llamaría.
  useEffect(() => {
    registerFly(fly);
  }, [fly, registerFly]);

  return (
    <motion.div
      ref={ref}
      className="absolute inset-0 z-10 cursor-grab touch-pan-y active:cursor-grabbing"
      style={{ x, rotate, opacity }}
      drag="x"
      dragMomentum={false}
      onDrag={(_, info: PanInfo) => {
        const width = ref.current?.offsetWidth ?? 360;
        const past = Math.abs(info.offset.x) > width * 0.35;
        if (past !== crossed.current) {
          crossed.current = past;
          if (past) navigator.vibrate?.(10);
        }
      }}
      onDragEnd={(_, info: PanInfo) => {
        const width = ref.current?.offsetWidth ?? 360;
        if (Math.abs(info.offset.x) > width * 0.35 || Math.abs(info.velocity.x) > 600)
          fly((info.offset.x || info.velocity.x) > 0 ? 1 : -1);
        // Soltó antes del umbral: vuelve al centro con un resorte.
        else void animate(x, 0, { type: "spring", stiffness: 400, damping: 30 });
      }}
      onTap={onTap}
      role="group"
      aria-label={`Pinta: ${card.garments.map((g) => g.code).join(", ")}`}
    >
      <CardFace card={card} bodyPhotoUrl={bodyPhotoUrl} />
      <motion.span
        style={{ opacity: likeOpacity }}
        className="absolute top-6 left-5 -rotate-12 rounded-lg border-4 border-oliva px-3 py-1 text-xl font-black text-oliva"
      >
        ME GUSTA
      </motion.span>
      <motion.span
        style={{ opacity: noOpacity }}
        className="absolute top-6 right-5 rotate-12 rounded-lg border-4 border-terracota px-3 py-1 text-xl font-black text-terracota"
      >
        NO
      </motion.span>
    </motion.div>
  );
}

/**
 * Tu foto (60 %) y las prendas recortadas por capa (40 %). Con el probador con tu foto (Fase 6)
 * activo, la foto se cambia por la pinta puesta cuando está lista.
 */
function CardFace({ card, bodyPhotoUrl }: { card: MatchCard; bodyPhotoUrl: string | null }) {
  const wornUrl = card.tryOn?.status === "READY" ? card.tryOn.url : null;
  const busy = card.tryOn?.status === "PENDING" || card.tryOn?.status === "PROCESSING";
  const photo = wornUrl ?? bodyPhotoUrl;
  return (
    <div className="flex h-full w-full overflow-hidden rounded-3xl bg-arena shadow-md select-none">
      <div className="relative w-[60%] bg-carbon/10">
        {wornUrl && (
          <span className="absolute top-2 left-2 z-10 rounded-full bg-carbon/80 px-2 py-0.5 text-[10px] text-hueso">
            Puesta con IA
          </span>
        )}
        {busy && (
          <span className="absolute top-2 left-2 z-10 animate-pulse rounded-full bg-hueso/85 px-2 py-0.5 text-[10px]">
            Probándotela…
          </span>
        )}
        {photo ? (
          <img
            crossOrigin="anonymous"
            src={photo}
            alt=""
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="grid h-full place-items-center p-4 text-center text-xs opacity-50">
            Tu foto de cuerpo entero va aquí
          </div>
        )}
        {card.source === "rules" && (
          <span className="absolute bottom-2 left-2 rounded-full bg-hueso/85 px-2 py-0.5 text-[10px]">
            Sugerida por tus reglas
          </span>
        )}
      </div>
      <ul className="flex w-[40%] flex-col gap-1 bg-hueso p-1.5">
        {card.garments.map((g) => (
          <li key={g.id} className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-arena/60">
            {(g.cutoutUrl ?? g.thumbUrl) && (
              <img
                crossOrigin="anonymous"
                src={g.cutoutUrl ?? g.thumbUrl!}
                alt=""
                draggable={false}
                className={`h-full w-full ${g.cutoutUrl ? "object-contain p-1" : "object-cover"}`}
              />
            )}
            <span
              className={`absolute bottom-1 left-1 rounded-full px-1.5 text-[10px] font-semibold ${
                card.protagonist === g.code ? "bg-camel text-hueso" : "bg-hueso/85"
              }`}
            >
              {g.code}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DetailSheet({ card, onClose }: { card: MatchCard; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-carbon/40" onClick={onClose}>
      <motion.div
        role="dialog"
        aria-label="Detalle de la pinta"
        initial={{ y: 80, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        onDragEnd={(_, info) => info.offset.y > 80 && onClose()}
        onClick={(e) => e.stopPropagation()}
        className="mx-auto max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-hueso px-5 pt-3 pb-8"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-carbon/20" />
        <h2 className="text-lg font-semibold">
          {card.name ?? card.garments.map((g) => g.code).join(" + ")}
        </h2>
        {card.explanation && <p className="mt-1 text-sm opacity-80">{card.explanation}</p>}
        {card.swapNote && (
          <p className="mt-2 rounded-xl bg-arena px-3 py-2 text-xs">Cambio: {card.swapNote}</p>
        )}
        <ul className="mt-4 space-y-2">
          {card.garments.map((g) => (
            <li key={g.id}>
              <Link
                to={`/closet/g/${g.id}`}
                className="flex items-center gap-3 rounded-2xl bg-arena px-2 py-2"
              >
                <span className="h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-hueso">
                  {(g.thumbUrl ?? g.cutoutUrl) && (
                    <img
                      crossOrigin="anonymous"
                      src={g.thumbUrl ?? g.cutoutUrl!}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  )}
                </span>
                <span className="min-w-0 text-sm">
                  <span className="font-semibold">{g.code}</span>{" "}
                  <span className="opacity-70">
                    {g.name ? `«${g.name}» · ` : ""}
                    {[g.subcategory, g.primaryColor].filter(Boolean).join(", ")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <WornPreview outfitId={card.outfitId} />
        <Link
          to={`/chat?outfit=${card.outfitId}`}
          className="mt-5 block w-full rounded-full bg-arena py-3 text-center text-sm font-medium"
        >
          Comentar esta pinta con la IA
        </Link>
        <button onClick={onClose} className="mt-2 w-full rounded-full bg-carbon py-3 text-hueso">
          Cerrar
        </button>
      </motion.div>
    </div>
  );
}

function RoundButton({
  label,
  onClick,
  tone,
  children,
}: {
  label: string;
  onClick: () => void;
  tone: "yes" | "no" | "info";
  children: React.ReactNode;
}) {
  const cls =
    tone === "yes"
      ? "h-16 w-16 bg-oliva text-2xl text-hueso"
      : tone === "no"
        ? "h-16 w-16 bg-terracota text-2xl text-hueso"
        : "h-11 w-11 bg-arena text-base font-semibold";
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className={`grid place-items-center rounded-full shadow-sm active:scale-95 ${cls}`}
    >
      {children}
    </button>
  );
}

function Skeleton({ text }: { text: string }) {
  return (
    <>
      {[2, 1, 0].map((i) => (
        <div
          key={i}
          className="absolute inset-0 animate-pulse rounded-3xl bg-arena"
          style={{
            transform: `scale(${1 - 0.05 * i}) translateY(${10 * i}px)`,
            opacity: 1 - 0.25 * i,
          }}
        />
      ))}
      <p className="absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 text-center text-sm opacity-60">
        {text}
      </p>
    </>
  );
}

function Empty({
  title,
  text,
  action,
  link,
}: {
  title: string;
  text: string;
  action?: { label: string; onClick: () => void };
  link?: { to: string; label: string };
}) {
  return (
    <div className="absolute inset-0 grid place-items-center rounded-3xl bg-arena p-6 text-center">
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-1 text-sm opacity-70">{text}</p>
        {action && (
          <button
            onClick={action.onClick}
            className="mt-4 rounded-full bg-carbon px-5 py-2.5 text-sm text-hueso"
          >
            {action.label}
          </button>
        )}
        {link && (
          <p className="mt-3">
            <Link to={link.to} className="text-sm underline">
              {link.label}
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

/** En el detalle: "Verla puesta" pide (o muestra) la pinta sobre tu foto. */
function WornPreview({ outfitId }: { outfitId: string }) {
  const settings = useTryOnSettings();
  const on = !!settings.data?.available && !!settings.data.enabled && settings.data.hasBodyPhoto;
  const view = useTryOn(outfitId, on);
  const ask = useRequestTryOn(outfitId);
  if (!on) return null;
  const v = view.data;
  const busy = v?.status === "PENDING" || v?.status === "PROCESSING" || ask.isPending;
  return (
    <div className="mt-5">
      {v?.status === "READY" && v.url ? (
        <img
          crossOrigin="anonymous"
          src={v.url}
          alt="La pinta puesta sobre tu foto"
          className="mx-auto max-h-[50dvh] rounded-2xl"
        />
      ) : busy ? (
        <p role="status" className="animate-pulse rounded-2xl bg-arena py-4 text-center text-sm">
          Probándotela… (≈ 30 s)
        </p>
      ) : (
        <button
          onClick={() => ask.mutate(v?.status === "ERROR")}
          className="w-full rounded-full bg-arena py-3 text-sm font-medium"
        >
          {v?.status === "ERROR" ? "No salió: intentar otra vez" : "Verla puesta en mi foto"}
        </button>
      )}
      {ask.isError && <p className="mt-1 text-xs text-terracota">{ask.error.message}</p>}
    </div>
  );
}

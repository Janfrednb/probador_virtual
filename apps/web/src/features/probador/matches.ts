import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  filterKey,
  type GarmentCategory,
  type MatchFilters,
  type SwipeActionInput,
} from "@pv/shared";
import { ApiError, api } from "../../lib/api.ts";

export interface CardGarment {
  id: string;
  code: string | null;
  name: string | null;
  category: GarmentCategory | null;
  subcategory: string | null;
  primaryColor: string | null;
  thumbUrl: string | null;
  cutoutUrl: string | null;
}

export interface MatchCard {
  id: string;
  outfitId: string;
  name: string | null;
  explanation: string | null;
  protagonist: string | null;
  swapNote: string | null;
  source: "ai" | "rules";
  garments: CardGarment[];
  /** Fase 6: la pinta puesta sobre tu foto (si el probador con tu foto está activo). */
  tryOn?: { status: "PENDING" | "PROCESSING" | "READY" | "ERROR"; url: string | null } | null;
}

const tryOnBusy = (c: MatchCard) =>
  c.tryOn?.status === "PENDING" || c.tryOn?.status === "PROCESSING";

export type DeckStatus = "ready" | "refilling" | "loading" | "exhausted" | "error" | "not_enough";

export interface Deck {
  status: DeckStatus;
  message: string | null;
  bodyPhotoUrl: string | null;
  cards: MatchCard[];
}

export const deckKey = (f: MatchFilters) => ["matches", filterKey(f)] as const;
export const LIKED_KEY = ["matches-liked"] as const;
export const STATS_KEY = ["matches-stats"] as const;

function query(f: MatchFilters): string {
  const p = new URLSearchParams();
  if (f.occasion) p.set("occasion", f.occasion);
  if (f.climate) p.set("climate", f.climate);
  if (f.rain) p.set("rain", "1");
  if (f.forgotten) p.set("forgotten", "1");
  const s = p.toString();
  return s ? `?${s}` : "";
}

/**
 * Operaciones de red por tarjeta, en fila: votar, deshacer y volver a votar la misma tarjeta
 * llegan a la API en el orden en que se hicieron, aunque se toquen muy rápido.
 */
const chains = new Map<string, Promise<unknown>>();
function inOrder<T>(cardId: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(cardId) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(cardId, next);
  void next
    .finally(() => chains.get(cardId) === next && chains.delete(cardId))
    .catch(() => undefined);
  return next;
}

/** Espera a que terminen los votos y deshaceres en camino. */
const settled = () => Promise.allSettled([...chains.values()]);

/** Pila del probador para unos filtros. Mientras se arma o repone, se refresca sola. */
export function useDeck(f: MatchFilters) {
  return useQuery({
    queryKey: deckKey(f),
    // Si hay votos en camino, se espera a que lleguen: si no, la respuesta traería la pila
    // de antes y pisaría lo que ya se ve (la tarjeta votada volvería, o la deshecha se iría).
    queryFn: async () => {
      await settled();
      return api<Deck>(`/v1/matches${query(f)}`);
    },
    staleTime: 30_000,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      if (s === "loading") return 2000;
      if (s === "refilling") return 4000;
      // La imagen puesta de las próximas tarjetas se está generando: se mira cada 5 s.
      return q.state.data?.cards.slice(0, 4).some(tryOnBusy) ? 5000 : false;
    },
  });
}

// ── Votos sin conexión: se guardan en el equipo y se envían al volver la red ──

const QUEUE = "pv-swipe-queue";
interface QueuedSwipe {
  cardId: string;
  action: SwipeActionInput;
  dwellMs?: number;
}
const readQueue = (): QueuedSwipe[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) ?? "[]") as QueuedSwipe[];
  } catch {
    return [];
  }
};
const writeQueue = (q: QueuedSwipe[]) =>
  q.length > 0 ? localStorage.setItem(QUEUE, JSON.stringify(q)) : localStorage.removeItem(QUEUE);

let flushing = false;
export async function flushSwipes(queryClient?: QueryClient) {
  if (flushing) return;
  flushing = true;
  try {
    let q = readQueue();
    while (q.length > 0) {
      try {
        await api("/v1/matches/swipe", { method: "POST", body: JSON.stringify(q[0]) });
      } catch (err) {
        // Sin red: se reintenta después. Tarjeta borrada o voto inválido: se descarta.
        if (err instanceof ApiError && err.status === 0) break;
      }
      q = q.slice(1);
      writeQueue(q);
    }
  } finally {
    flushing = false;
  }
  if (queryClient) void queryClient.invalidateQueries({ queryKey: ["matches"] });
}

/** Envía los votos pendientes al abrir el probador y cuando vuelve la conexión. */
export function useFlushSwipesOnline() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void flushSwipes(queryClient);
    const on = () => void flushSwipes(queryClient);
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [queryClient]);
}

/** Vota la tarjeta de arriba: sale de la pila al instante (sin esperar a la API). */
export function useSwipe(f: MatchFilters) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: QueuedSwipe) =>
      inOrder(v.cardId, async () => {
        try {
          return await api<{ ok: boolean }>("/v1/matches/swipe", {
            method: "POST",
            body: JSON.stringify(v),
          });
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            writeQueue([...readQueue(), v]);
            return { ok: true };
          }
          throw err;
        }
      }),
    onMutate: async (v) => {
      await queryClient.cancelQueries({ queryKey: deckKey(f) });
      queryClient.setQueryData<Deck>(deckKey(f), (d) =>
        d ? { ...d, cards: d.cards.filter((c) => c.id !== v.cardId) } : d,
      );
    },
    onSuccess: (_r, v) => {
      if (v.action === "LIKE") void queryClient.invalidateQueries({ queryKey: LIKED_KEY });
      // Al quedar pocas la API ya pidió más: se consulta para ver "reponiendo".
      const left = queryClient.getQueryData<Deck>(deckKey(f))?.cards.length ?? 0;
      if (left <= 7) void queryClient.invalidateQueries({ queryKey: deckKey(f) });
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: deckKey(f) }),
  });
}

/** Deshacer el último voto: la tarjeta vuelve arriba. */
export function useUndoSwipe(f: MatchFilters) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (card: MatchCard) =>
      inOrder(card.id, async () => {
        // Si el voto aún no salió del equipo, basta con quitarlo de la cola.
        const q = readQueue();
        if (q.some((x) => x.cardId === card.id)) {
          writeQueue(q.filter((x) => x.cardId !== card.id));
          return;
        }
        await api("/v1/matches/undo", {
          method: "POST",
          body: JSON.stringify({ cardId: card.id }),
        });
      }),
    onMutate: async (card) => {
      await queryClient.cancelQueries({ queryKey: deckKey(f) });
      queryClient.setQueryData<Deck>(deckKey(f), (d) =>
        d && !d.cards.some((c) => c.id === card.id) ? { ...d, cards: [card, ...d.cards] } : d,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: LIKED_KEY });
    },
  });
}

/** Volver a buscar pintas (tras "agotada" o "error"). */
export function useRefreshDeck(f: MatchFilters) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api("/v1/matches/refresh", { method: "POST", body: JSON.stringify(f) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: deckKey(f) }),
  });
}

export interface LikedOutfit {
  id: string;
  outfitId: string;
  name: string | null;
  explanation: string | null;
  swipedAt: string;
  garments: CardGarment[];
}

export function useLiked() {
  return useQuery({
    queryKey: LIKED_KEY,
    queryFn: () => api<{ outfits: LikedOutfit[] }>("/v1/matches/liked"),
  });
}

export function useUnsaveLiked() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (outfitId: string) =>
      api(`/v1/matches/liked/${outfitId}/remove`, { method: "POST" }),
    onMutate: (outfitId) => {
      queryClient.setQueryData<{ outfits: LikedOutfit[] }>(LIKED_KEY, (d) =>
        d ? { outfits: d.outfits.filter((o) => o.outfitId !== outfitId) } : d,
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: LIKED_KEY }),
  });
}

export interface MatchStats {
  total: number;
  likes: number;
  firstRate: number | null;
  recentRate: number | null;
  tastes: { gusta: string[]; noGusta: string[]; actualizado: string } | null;
}

export function useMatchStats() {
  return useQuery({
    queryKey: STATS_KEY,
    queryFn: () => api<MatchStats>("/v1/matches/stats"),
  });
}

// ── Filtros recordados en el equipo ──

const FILTERS = "pv-probador-filters";
export function loadFilters(): MatchFilters {
  try {
    return JSON.parse(localStorage.getItem(FILTERS) ?? "{}") as MatchFilters;
  } catch {
    return {};
  }
}
export const saveFilters = (f: MatchFilters) => localStorage.setItem(FILTERS, JSON.stringify(f));

/** Precarga las imágenes de las próximas tarjetas (doc 07 §7.5). */
export function usePreloadCards(cards: MatchCard[] | undefined, bodyPhotoUrl?: string | null) {
  useEffect(() => {
    const urls = [
      ...(bodyPhotoUrl ? [bodyPhotoUrl] : []),
      ...(cards ?? []).slice(0, 4).flatMap((c) => c.garments.map((g) => g.cutoutUrl ?? g.thumbUrl)),
      ...(cards ?? []).slice(0, 4).map((c) => c.tryOn?.url ?? null),
    ];
    for (const u of urls) {
      if (!u) continue;
      const img = new Image();
      img.crossOrigin = "anonymous"; // igual que las <img> de la app: misma entrada de caché
      img.src = u;
    }
  }, [cards, bodyPhotoUrl]);
}

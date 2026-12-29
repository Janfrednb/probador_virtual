import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import type { CardGarment } from "../probador/matches.ts";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  outfits: { index: number; name: string; why: string; saved: boolean; garments: CardGarment[] }[];
  actions: { index: number; type: string; label: string; applied: boolean }[];
}

export interface ChatPrefs {
  notes: { id: string; text: string; at: string }[];
  avoidPairs: { id: string; codes: string[] }[];
  maxRepeat: number;
}

interface ChatView {
  messages: ChatMessage[];
  prefs: ChatPrefs;
}

const KEY = ["chat"] as const;

export function useChat() {
  return useQuery({ queryKey: KEY, queryFn: () => api<ChatView>("/v1/chat") });
}

/** El probador se rearma cuando cambian los gustos. */
function invalidateDecks(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["matches"] });
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { text: string; outfitId?: string }) =>
      api<ChatView>("/v1/chat", { method: "POST", body: JSON.stringify(v) }),
    // Se ve el mensaje al instante mientras el asesor responde.
    onMutate: (v) =>
      queryClient.setQueryData<ChatView>(KEY, (c) =>
        c
          ? {
              ...c,
              messages: [
                ...c.messages,
                {
                  id: `local-${Date.now()}`,
                  role: "user",
                  text: v.text,
                  createdAt: new Date().toISOString(),
                  outfits: [],
                  actions: [],
                },
              ],
            }
          : c,
      ),
    onSuccess: (c) => queryClient.setQueryData(KEY, c),
    onError: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useApplyAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, index }: { id: string; index: number }) =>
      api<{ ok: boolean; discarded: number }>(`/v1/chat/${id}/actions/${index}`, {
        method: "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY });
      invalidateDecks(queryClient);
    },
  });
}

export function useSaveChatOutfit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, index }: { id: string; index: number }) =>
      api(`/v1/chat/${id}/outfits/${index}/save`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function usePatchPrefs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { removeNote?: string; removePair?: string; maxRepeat?: number }) =>
      api<ChatView>("/v1/chat/prefs", { method: "PATCH", body: JSON.stringify(v) }),
    onSuccess: (c) => {
      queryClient.setQueryData(KEY, c);
      invalidateDecks(queryClient);
    },
  });
}

export function useClearChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api("/v1/chat", { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

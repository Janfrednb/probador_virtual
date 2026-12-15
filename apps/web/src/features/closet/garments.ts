import { useQuery } from "@tanstack/react-query";
import type { GarmentCategory, GarmentStatus } from "@pv/shared";
import { api } from "../../lib/api.ts";

export interface Garment {
  id: string;
  code: string | null;
  category: GarmentCategory | null;
  status: GarmentStatus;
  primaryColor: string | null;
  fit: string | null;
  brand: string | null;
  size: string | null;
  createdAt: string;
  photoUrl: string | null;
  cutoutUrl: string | null;
}

export type CreateGarmentResult =
  | { ok: true; created: boolean; garment: Omit<Garment, "photoUrl" | "cutoutUrl"> }
  | { ok: false; error: { code: string; message: string } };

export const GARMENTS_KEY = ["garments"] as const;

export function useGarments() {
  return useQuery({
    queryKey: GARMENTS_KEY,
    queryFn: async () => (await api<{ garments: Garment[] }>("/v1/garments")).garments,
    // Las URLs firmadas duran 1 h: se refrescan antes de que venzan.
    staleTime: 10 * 60_000,
    refetchInterval: 45 * 60_000,
  });
}

export function createGarments(items: { photoPath: string; category: GarmentCategory; code?: string }[]) {
  return api<{ results: CreateGarmentResult[] }>("/v1/garments", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

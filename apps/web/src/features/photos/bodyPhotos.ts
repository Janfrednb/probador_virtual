import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BodyPhotoType } from "@pv/shared";
import { api } from "../../lib/api.ts";
import { uploadPhotos } from "../../lib/uploads.ts";

export interface BodyPhoto {
  id: string;
  type: BodyPhotoType;
  isPrimary: boolean;
  takenAt: string;
  /** Firmada por 10 min. */
  url: string | null;
}

export const BODY_PHOTOS_KEY = ["body-photos"] as const;

export function useBodyPhotos() {
  return useQuery({
    queryKey: BODY_PHOTOS_KEY,
    queryFn: async () => (await api<{ photos: BodyPhoto[] }>("/v1/body-photos")).photos,
    // Las URLs duran 10 min: se renuevan antes.
    staleTime: 4 * 60_000,
    refetchInterval: 8 * 60_000,
  });
}

/** Comprime, sube al bucket privado y registra la foto (reemplaza la anterior de ese tipo). */
export function useSaveBodyPhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ type, file }: { type: BodyPhotoType; file: File }) => {
      const [r] = await uploadPhotos("body-photos", [file]);
      if (!r?.ok) throw r?.error ?? new Error("No se pudo subir la foto");
      return api<BodyPhoto>("/v1/body-photos", {
        method: "POST",
        body: JSON.stringify({ type, storagePath: r.storagePath }),
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BODY_PHOTOS_KEY }),
  });
}

export function useDeleteBodyPhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/v1/body-photos/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BODY_PHOTOS_KEY }),
  });
}

export interface PhotoGuide {
  title: string;
  short: string;
  /** Las de cuerpo completo necesitan el celular apoyado: temporizador por defecto. */
  timerSec: number;
  tips: string[];
}

export const PHOTO_GUIDE: Record<BodyPhotoType, PhotoGuide> = {
  BODY_FRONT: {
    title: "Cuerpo de frente",
    short: "De pies a cabeza, de frente",
    timerSec: 10,
    tips: [
      "Apoya el celular a la altura del pecho, a unos 2-3 m",
      "Luz natural de día, de frente a una ventana",
      "Ropa ajustada o de tu talla, que deje ver la silueta",
      "Brazos un poco separados del cuerpo, postura natural",
      "Fondo liso y sin filtros",
    ],
  },
  BODY_SIDE: {
    title: "Cuerpo de lado",
    short: "De pies a cabeza, de perfil",
    timerSec: 10,
    tips: [
      "Mismo lugar y luz que la de frente",
      "Gira 90°: hombro hacia la cámara",
      "Postura natural, sin meter el estómago ni sacar pecho",
      "Que se vean los pies y la cabeza completos",
    ],
  },
  FACE_FRONT: {
    title: "Cara de frente",
    short: "Rostro y hombros, mirando a la cámara",
    timerSec: 0,
    tips: [
      "Luz natural de día, de frente; sin sombras fuertes",
      "Sin gafas ni gorra; el pelo como lo llevas a diario",
      "Cámara a la altura de los ojos, sin filtros ni modo retrato",
      "Expresión neutra",
    ],
  },
  FACE_PROFILE: {
    title: "Cara de perfil",
    short: "Rostro de lado, mostrando la mandíbula",
    timerSec: 3,
    tips: [
      "Gira 90° y mira al frente, no a la cámara",
      "Pelo detrás de la oreja si lo tienes largo",
      "Que se vean la mandíbula, la nuca y la barba (si tienes)",
    ],
  },
};

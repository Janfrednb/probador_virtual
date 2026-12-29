import type { GarmentCategory } from "@pv/shared";

/**
 * Fase 6 · Virtual try-on (docs/06-virtual-try-on.md). El proveedor viste UNA prenda por
 * llamada; una pinta se arma encadenando llamadas (abajo → arriba → capa) sobre el resultado
 * anterior. Zapatos y accesorios no se visten: la tarjeta los muestra aparte.
 */

export type TryOnCategory = "tops" | "bottoms" | "one-pieces";

export interface TryOnStep {
  garmentId: string;
  category: TryOnCategory;
}

export interface TryOnProvider {
  name: string;
  /** Precio de lista por llamada (USD). */
  costPerCallUsd: number;
  /** Viste una prenda. `modelImage` y `garmentImage`: URL https o data URI. Devuelve data URI o URL. */
  render(modelImage: string, garmentImage: string, category: TryOnCategory): Promise<string>;
}

/** Máximo de prendas que se visten por pinta (cada una es una llamada que cuesta). */
export const MAX_STEPS = 3;

/**
 * Orden de vestido: vestido o (pantalón, luego camisa), y la chaqueta encima al final.
 * Zapatos y accesorios quedan fuera.
 */
export function planSteps(
  garments: { id: string; category: GarmentCategory | null }[],
): TryOnStep[] {
  const of = (c: GarmentCategory) => garments.filter((g) => g.category === c);
  const steps: TryOnStep[] = [];
  const dress = of("DRESS")[0];
  if (dress) steps.push({ garmentId: dress.id, category: "one-pieces" });
  else {
    const bottom = of("BOTTOM")[0];
    const top = of("TOP")[0];
    if (bottom) steps.push({ garmentId: bottom.id, category: "bottoms" });
    if (top) steps.push({ garmentId: top.id, category: "tops" });
  }
  const outer = of("OUTERWEAR")[0];
  if (outer) steps.push({ garmentId: outer.id, category: "tops" });
  return steps.slice(0, MAX_STEPS);
}

export class TryOnProviderError extends Error {
  /** No vale la pena reintentar (foto rechazada, datos inválidos). */
  readonly permanent: boolean;
  constructor(message: string, permanent = false) {
    super(message);
    this.permanent = permanent;
  }
}

const FASHN_URL = "https://fal.run/fal-ai/fashn/tryon/v1.6";

/** FASHN v1.6 vía fal.ai (llamada síncrona; con sync_mode la imagen vuelve como data URI). */
export function fashnProvider(key: string, fetchImpl: typeof fetch = fetch): TryOnProvider {
  return {
    name: "fashn-v1.6",
    costPerCallUsd: 0.075,
    async render(modelImage, garmentImage, category) {
      const res = await fetchImpl(FASHN_URL, {
        method: "POST",
        headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model_image: modelImage,
          garment_image: garmentImage,
          category,
          mode: "balanced",
          garment_photo_type: "auto",
          moderation_level: "permissive",
          num_samples: 1,
          segmentation_free: true,
          output_format: "jpeg",
          sync_mode: true,
        }),
        // 3 llamadas × 90 s < 5 min, el tiempo tras el que la cola da un trabajo por abandonado.
        signal: AbortSignal.timeout(90_000),
      }).catch((err: unknown) => {
        throw new TryOnProviderError(`No respondió el proveedor: ${String(err)}`);
      });
      const text = await res.text();
      if (!res.ok) {
        // 4xx (salvo 429) = la petición no sirve: no se reintenta y no se cobra.
        const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
        throw new TryOnProviderError(`fal ${res.status}: ${text.slice(0, 300)}`, permanent);
      }
      let url: string | undefined;
      try {
        url = (JSON.parse(text) as { images?: { url?: string }[] }).images?.[0]?.url;
      } catch {
        url = undefined;
      }
      if (!url) throw new TryOnProviderError("El proveedor no devolvió imagen");
      return url;
    },
  };
}

/** Proveedor configurado, o null si no hay llave (el try-on queda apagado y se ve el collage). */
export function configuredProvider(env = process.env): TryOnProvider | null {
  if (env.TRYON_PROVIDER === "off") return null;
  // Solo para pruebas locales (e2e): devuelve la foto tal cual, sin llamar a nadie.
  if (env.TRYON_PROVIDER === "fake" && env.NODE_ENV !== "production") return fakeProvider();
  return env.FAL_KEY ? fashnProvider(env.FAL_KEY) : null;
}

/** Bytes de una imagen devuelta (data URI o URL https). */
export async function imageBytes(
  ref: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(ref);
  if (m) {
    const data = m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!));
    return { bytes: new Uint8Array(data), contentType: m[1] ?? "image/jpeg" };
  }
  if (!ref.startsWith("https://")) throw new TryOnProviderError("Imagen de resultado inválida");
  const res = await fetchImpl(ref, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new TryOnProviderError(`No se pudo bajar el resultado (${res.status})`);
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    contentType: res.headers.get("content-type") ?? "image/jpeg",
  };
}

/** Proveedor de prueba: "viste" devolviendo la misma foto (no cuesta, no sale de la app). */
export function fakeProvider(): TryOnProvider {
  return {
    name: "prueba",
    costPerCallUsd: 0,
    render: async (modelImage) => modelImage,
  };
}

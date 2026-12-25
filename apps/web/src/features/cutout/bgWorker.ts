/// <reference lib="webworker" />
/**
 * Quita el fondo de una foto de prenda en el celular (2.6), sin servidores ni costo:
 * modelo RMBG-1.4 cuantizado (≈ 44 MB, se descarga una vez y queda en caché) corriendo con
 * onnxruntime-web (WASM, servido por la propia app; no entra al precache de la PWA) dentro de
 * este worker, para no congelar la pantalla.
 * Licencia del modelo: uso no comercial (bria-rmbg-1.4). Para uso comercial, cambiar por
 * BiRefNet-lite (MIT).
 */
import * as ort from "onnxruntime-web/wasm";

const MODEL_URL = "https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model_quantized.onnx";
const MODEL_CACHE = "pv-models-v1";
const SIZE = 1024;
/** Lado máximo del recorte que se guarda. */
const MAX_OUT = 1600;

export type WorkerRequest = { id: number; image: Blob };
export type WorkerResponse =
  | { id: number; type: "progress"; loaded: number; total: number }
  | { id: number; type: "done"; blob: Blob }
  | { id: number; type: "error"; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, navigator.hardwareConcurrency || 1)
  : 1;

let session: Promise<ort.InferenceSession> | null = null;

async function modelBytes(onProgress: (loaded: number, total: number) => void) {
  const cache = "caches" in self ? await caches.open(MODEL_CACHE) : null;
  const hit = await cache?.match(MODEL_URL);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(MODEL_URL);
  if (!res.ok || !res.body) throw new Error(`No se pudo descargar el modelo (HTTP ${res.status})`);
  const total = Number(res.headers.get("content-length")) || 44_400_000;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    onProgress(loaded, total);
  }
  const bytes = new Uint8Array(loaded);
  let off = 0;
  for (const p of parts) {
    bytes.set(p, off);
    off += p.length;
  }
  await cache?.put(MODEL_URL, new Response(bytes)).catch(() => undefined);
  return bytes;
}

function getSession(onProgress: (loaded: number, total: number) => void) {
  session ??= modelBytes(onProgress)
    .then((b) => ort.InferenceSession.create(b, { executionProviders: ["wasm"] }))
    .catch((err) => {
      session = null; // permitir reintentar
      throw err;
    });
  return session;
}

async function removeBackground(image: Blob, onProgress: (l: number, t: number) => void) {
  const s = await getSession(onProgress);
  const bmp = await createImageBitmap(image);
  const scale = Math.min(1, MAX_OUT / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * scale);
  const H = Math.round(bmp.height * scale);

  // Entrada: 1024×1024 RGB, (v/255 − 0.5) / 1 (preprocessor_config del modelo).
  const inCanvas = new OffscreenCanvas(SIZE, SIZE);
  const inCtx = inCanvas.getContext("2d", { willReadFrequently: true })!;
  inCtx.drawImage(bmp, 0, 0, SIZE, SIZE);
  const px = inCtx.getImageData(0, 0, SIZE, SIZE).data;
  const plane = SIZE * SIZE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = px[i * 4]! / 255 - 0.5;
    input[plane + i] = px[i * 4 + 1]! / 255 - 0.5;
    input[2 * plane + i] = px[i * 4 + 2]! / 255 - 0.5;
  }
  const out = await s.run({
    [s.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]),
  });
  const mask = out[s.outputNames[0]!]!.data as Float32Array;
  let min = Infinity;
  let max = -Infinity;
  for (const v of mask) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min || 1;

  // Máscara 1024² → tamaño de salida (el escalado del canvas interpola).
  const maskCanvas = new OffscreenCanvas(SIZE, SIZE);
  const maskCtx = maskCanvas.getContext("2d")!;
  const mImg = maskCtx.createImageData(SIZE, SIZE);
  for (let i = 0; i < plane; i++)
    mImg.data[i * 4 + 3] = Math.round(((mask[i]! - min) / range) * 255);
  maskCtx.putImageData(mImg, 0, 0);
  const full = new OffscreenCanvas(W, H);
  const fullCtx = full.getContext("2d", { willReadFrequently: true })!;
  fullCtx.drawImage(maskCanvas, 0, 0, W, H);
  const alpha = fullCtx.getImageData(0, 0, W, H).data;
  fullCtx.clearRect(0, 0, W, H);
  fullCtx.drawImage(bmp, 0, 0, W, H);
  const rgba = fullCtx.getImageData(0, 0, W, H);

  // Alfa + recuadro de lo que quedó (para recortar los bordes vacíos).
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  let kept = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const a = alpha[i + 3]!;
      rgba.data[i + 3] = a;
      if (a > 32) {
        kept++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (kept < W * H * 0.02) throw new Error("No encontré una prenda clara en la foto");
  fullCtx.putImageData(rgba, 0, 0);

  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad);
  y1 = Math.min(H - 1, y1 + pad);
  const crop = new OffscreenCanvas(x1 - x0 + 1, y1 - y0 + 1);
  crop.getContext("2d")!.drawImage(full, -x0, -y0);
  const webp = await crop.convertToBlob({ type: "image/webp", quality: 0.9 });
  // Safari no codifica WebP: ahí sale PNG (también guarda transparencia).
  return webp.type === "image/webp" ? webp : crop.convertToBlob({ type: "image/png" });
}

// Una foto a la vez: el modelo ocupa mucha memoria en el celular.
let queue = Promise.resolve();
ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, image } = e.data;
  queue = queue.then(async () => {
    try {
      const blob = await removeBackground(image, (loaded, total) =>
        ctx.postMessage({ id, type: "progress", loaded, total } satisfies WorkerResponse),
      );
      ctx.postMessage({ id, type: "done", blob } satisfies WorkerResponse);
    } catch (err) {
      ctx.postMessage({
        id,
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      } satisfies WorkerResponse);
    }
  });
};

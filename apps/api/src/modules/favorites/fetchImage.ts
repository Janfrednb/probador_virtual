import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { badRequest } from "../../lib/errors.ts";

/**
 * Baja la imagen de un enlace compartido (Pinterest, una tienda, un blog). Si el enlace es una
 * página, toma su imagen de vista previa (og:image). Protección contra SSRF: solo https, solo
 * direcciones públicas (también en cada redirección), tiempo y tamaño limitados.
 */

const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_HTML = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 10_000;
const UA = "Mozilla/5.0 (compatible; LinkPreview/1.0)";

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

/** ¿La IP es privada, local o reservada? (no se le pide nada a esas) */
export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateIp(v6.slice(7));
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe8") ||
    v6.startsWith("fe9") ||
    v6.startsWith("fea") ||
    v6.startsWith("feb") ||
    v6.startsWith("ff")
  );
}

async function assertPublic(url: URL) {
  if (url.protocol !== "https:") throw badRequest("El enlace debe empezar por https://");
  if (url.username || url.password) throw badRequest("Enlace inválido");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (ips.length === 0 || ips.some(isPrivateIp)) throw badRequest("Ese enlace no se puede abrir");
}

/** GET con redirecciones revisadas una por una. */
async function safeGet(raw: string): Promise<{ res: Response; url: URL }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw badRequest("Ese enlace no es válido");
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": UA, Accept: "text/html,image/*;q=0.9,*/*;q=0.5" },
    }).catch(() => {
      throw badRequest("No se pudo abrir el enlace");
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      await res.body?.cancel();
      continue;
    }
    if (!res.ok) throw badRequest(`El sitio respondió ${res.status}: no deja ver la imagen`);
    return { res, url };
  }
  throw badRequest("El enlace redirige demasiadas veces");
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) throw badRequest("La imagen es demasiado grande");
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw badRequest("La imagen es demasiado grande");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Tipo real por los primeros bytes (no se confía en el Content-Type). */
export function sniffImage(b: Uint8Array): ImageType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp";
  return null;
}

/** La imagen de vista previa de una página (og:image, twitter:image o image_src). */
export function previewImageOf(html: string, base: URL): string | null {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
  const attr = (tag: string, name: string) =>
    new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? null;
  for (const key of ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]) {
    const tag = metas.find((t) => (attr(t, "property") ?? attr(t, "name"))?.toLowerCase() === key);
    const content = tag ? attr(tag, "content") : null;
    if (content) return new URL(content.replace(/&amp;/g, "&"), base).toString();
  }
  const link = /<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*>/i.exec(html)?.[0];
  const href = link ? attr(link, "href") : null;
  return href ? new URL(href, base).toString() : null;
}

export async function fetchImage(raw: string): Promise<{ bytes: Uint8Array; type: ImageType }> {
  const first = await safeGet(raw);
  const ctype = first.res.headers.get("content-type") ?? "";
  let res = first.res;
  if (ctype.includes("text/html")) {
    const html = new TextDecoder().decode(await readCapped(res, MAX_HTML));
    const img = previewImageOf(html, first.url);
    if (!img)
      throw badRequest(
        "No encontré una imagen en ese enlace. Guarda la imagen o toma una captura y súbela.",
      );
    res = (await safeGet(img)).res;
  }
  const bytes = await readCapped(res, MAX_IMAGE);
  const type = sniffImage(bytes);
  if (!type) throw badRequest("Ese enlace no trae una foto que pueda leer (JPG, PNG o WebP)");
  return { bytes, type };
}

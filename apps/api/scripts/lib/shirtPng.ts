import { deflateSync } from "node:zlib";

type Rgb = [number, number, number];

/** PNG RGB de `w`×`h` píxeles a partir del color de cada uno. */
export function paintPng(w: number, h: number, color: (x: number, y: number) => Rgb): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0; // filtro "none"
    for (let x = 0; x < w; x++) raw.set(color(x, y), row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Dibuja una camiseta de color liso sobre fondo blanco y la devuelve como PNG.
 * Sirve para probar el etiquetado con IA sin usar fotos reales de nadie.
 * `noise` cambia un píxel de la esquina: misma camiseta, bytes distintos (otra entrada de caché).
 */
export function shirtPng(rgb: Rgb, noise = 0, size = 256): Buffer {
  const inShirt = (x: number, y: number) => {
    const u = x / size;
    const v = y / size;
    const body = u > 0.3 && u < 0.7 && v > 0.22 && v < 0.88;
    const sleeves =
      v > 0.22 && v < 0.42 && u > 0.12 && u < 0.88 && v < 0.22 + (0.5 - Math.abs(u - 0.5)) * 0.9;
    const neck = (u - 0.5) ** 2 + (v - 0.2) ** 2 < 0.006;
    return (body || sleeves) && !neck;
  };
  return paintPng(size, size, (x, y) => {
    if (x === 0 && y === 0) return [255, 255, 255 - (noise % 200)];
    return inShirt(x, y) ? rgb : [255, 255, 255];
  });
}

const SKIN: Rgb = [198, 152, 118];
const HAIR: Rgb = [52, 36, 28];
const WALL: Rgb = [236, 232, 226];

/**
 * Maniquí dibujado (no es una persona): silueta de cuerpo o cara para probar el perfil con IA
 * sin fotos reales. `kind` decide el encuadre.
 */
export function figurePng(kind: "body" | "face", w = 240, h = 400): Buffer {
  return paintPng(w, h, (x, y) => {
    const u = x / w;
    const v = y / h;
    if (kind === "face") {
      const hair = (u - 0.5) ** 2 / 0.09 + (v - 0.4) ** 2 / 0.08 < 1 && v < 0.34;
      const face = (u - 0.5) ** 2 / 0.07 + (v - 0.48) ** 2 / 0.09 < 1;
      const neck = Math.abs(u - 0.5) < 0.1 && v > 0.7 && v < 0.85;
      const shirt = v >= 0.82 && Math.abs(u - 0.5) < 0.42;
      if (hair) return HAIR;
      if (face || neck) return SKIN;
      if (shirt) return [40, 52, 80];
      return WALL;
    }
    const head = (u - 0.5) ** 2 / 0.006 + (v - 0.09) ** 2 / 0.003 < 1;
    const torso = Math.abs(u - 0.5) < 0.16 - (v - 0.17) * 0.12 && v > 0.16 && v < 0.5;
    const arms = Math.abs(Math.abs(u - 0.5) - 0.21) < 0.04 && v > 0.17 && v < 0.5;
    const legs = Math.abs(Math.abs(u - 0.5) - 0.07) < 0.055 && v >= 0.5 && v < 0.93;
    const shoes = Math.abs(Math.abs(u - 0.5) - 0.08) < 0.065 && v >= 0.93 && v < 0.97;
    if (head) return SKIN;
    if (torso || arms) return [240, 240, 236]; // camiseta blanca
    if (legs) return [44, 62, 96]; // jean
    if (shoes) return [30, 30, 30];
    return WALL;
  });
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

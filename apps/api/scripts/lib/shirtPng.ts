import { deflateSync } from "node:zlib";

/**
 * Dibuja una camiseta de color liso sobre fondo blanco y la devuelve como PNG.
 * Sirve para probar el etiquetado con IA sin usar fotos reales de nadie.
 * `noise` cambia un píxel de la esquina: misma camiseta, bytes distintos (otra entrada de caché).
 */
export function shirtPng(rgb: [number, number, number], noise = 0, size = 256): Buffer {
  const inShirt = (x: number, y: number) => {
    const u = x / size;
    const v = y / size;
    const body = u > 0.3 && u < 0.7 && v > 0.22 && v < 0.88;
    const sleeves =
      v > 0.22 && v < 0.42 && u > 0.12 && u < 0.88 && v < 0.22 + (0.5 - Math.abs(u - 0.5)) * 0.9;
    const neck = (u - 0.5) ** 2 + (v - 0.2) ** 2 < 0.006;
    return (body || sleeves) && !neck;
  };
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0; // filtro "none"
    for (let x = 0; x < size; x++) {
      const [r, g, b] = inShirt(x, y) ? rgb : [255, 255, 255];
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  raw.set([255, 255, 255 - (noise % 200)], 1); // píxel (0,0)

  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

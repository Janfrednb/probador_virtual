import type { HairCut, HairResult } from "./hair.ts";

/** Colores de la app (tokens de Tailwind) para la imagen de la tarjeta. */
const HUESO = "#f5f1ea";
const CARBON = "#2b2620";
const CAMEL = "#c19a6b";

/** Parte un texto en líneas que caben en `max` px. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Dibuja la tarjeta para el barbero en un PNG vertical (1080 × alto variable) para compartir
 * por WhatsApp o guardar. Solo texto: no lleva tus fotos.
 */
export async function barberCardPng(cut: HairCut, r: HairResult): Promise<Blob> {
  const W = 1080;
  const PAD = 80;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = (size: number, weight = 400) =>
    `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  // Primero se mide (alto variable) y luego se dibuja.
  type Op = {
    text: string;
    size: number;
    weight?: number;
    color?: string;
    gap: number;
    bullet?: boolean;
  };
  const ops: Op[] = [
    { text: "PARA EL BARBERO", size: 34, weight: 600, color: CAMEL, gap: 24 },
    { text: cut.nombre, size: 64, weight: 700, gap: 40 },
    { text: `"${cut.frase_para_pedirlo}"`, size: 40, weight: 400, gap: 48 },
    ...cut.instrucciones_barbero.map((t) => ({ text: t, size: 40, gap: 20, bullet: true })),
  ];
  if (r.barba) {
    ops.push({ text: "BARBA", size: 34, weight: 600, color: CAMEL, gap: 20 });
    ops.push({ text: r.barba.estilo, size: 44, weight: 600, gap: 16 });
    for (const l of r.barba.largos)
      ops.push({ text: `${l.zona}: ${l.largo}`, size: 40, gap: 12, bullet: true });
    if (r.barba.lineas) ops.push({ text: r.barba.lineas, size: 40, gap: 20, bullet: true });
  }
  ops.push({
    text: `Volver cada ${cut.mantenimiento_semanas} semana${cut.mantenimiento_semanas === 1 ? "" : "s"}`,
    size: 34,
    color: "#7a716a",
    gap: 0,
  });

  const indent = 44;
  const layout = ops.map((o) => {
    ctx.font = font(o.size, o.weight);
    const lines = wrap(ctx, o.text, W - PAD * 2 - (o.bullet ? indent : 0));
    return { ...o, lines, h: lines.length * o.size * 1.3 };
  });
  const sectionGap = 36;
  let H = PAD * 2 + layout.reduce((s, o) => s + o.h + o.gap, 0) + (r.barba ? sectionGap : 0);
  H = Math.max(H, 1350);
  canvas.width = W;
  canvas.height = Math.ceil(H);

  ctx.fillStyle = HUESO;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "top";
  let y = PAD;
  for (const o of layout) {
    if (o.text === "BARBA") y += sectionGap;
    ctx.font = font(o.size, o.weight);
    ctx.fillStyle = o.color ?? CARBON;
    const x = PAD + (o.bullet ? indent : 0);
    if (o.bullet) {
      ctx.fillStyle = CAMEL;
      ctx.beginPath();
      ctx.arc(PAD + 12, y + o.size * 0.6, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = CARBON;
    }
    for (const line of o.lines) {
      ctx.fillText(line, x, y);
      y += o.size * 1.3;
    }
    y += o.gap;
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("No se pudo crear la imagen"))),
      "image/png",
    ),
  );
}

/** Comparte la imagen (WhatsApp, etc.) o, si el navegador no puede, la descarga. */
export async function shareOrDownload(blob: Blob, name: string): Promise<"shared" | "downloaded"> {
  const file = new File([blob], name, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Para el barbero" });
      return "shared";
    } catch (err) {
      if ((err as Error).name === "AbortError") return "shared";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}

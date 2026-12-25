/** Utilidades de los evals 2.7 y 2.12. Las fotos y los casos viven en evals/local/ (fuera de git). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";
import type { StorageClient } from "../../src/lib/storage.ts";
import { BODY_TALK } from "../../src/modules/profile/generate.ts";

export const LOCAL = resolve(dirname(fileURLToPath(import.meta.url)), "../../evals/local");

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** La persona dueña del clóset, por su nombre en la app ("--usuario Jan"). */
export async function findUser(db: PrismaClient, name: string | undefined) {
  if (!name) throw new Error('Falta --usuario "<tu nombre en la app>"');
  const users = await db.user.findMany({
    where: { displayName: { equals: name, mode: "insensitive" } },
    select: { id: true, displayName: true },
  });
  if (users.length !== 1)
    throw new Error(`Se esperaba 1 usuario llamado "${name}" y hay ${users.length}`);
  return users[0]!;
}

export function loadCases<T extends z.ZodType>(file: string, schema: T): z.infer<T> {
  const path = join(LOCAL, file);
  if (!existsSync(path))
    throw new Error(
      `No existe ${path}. Copia el ejemplo de evals/ y llénalo (ver evals/README.md).`,
    );
  const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success)
    throw new Error(`${file} no tiene el formato esperado:\n${parsed.error.message}`);
  return parsed.data;
}

type MediaType = "image/jpeg" | "image/png" | "image/webp";
const MEDIA: Record<string, MediaType> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const MAX_BYTES = 4_500_000; // la API de Claude acepta hasta 5 MB por imagen

/** Foto local (evals/local/<carpeta>/<archivo>) o la de una prenda del clóset por su código. */
export async function loadPhoto(
  db: PrismaClient,
  storage: StorageClient,
  userId: string,
  c: { foto?: string; codigo?: string },
  folder: string,
): Promise<{ base64: string; mediaType: MediaType; label: string }> {
  if (c.foto) {
    const path = join(LOCAL, folder, c.foto);
    const mediaType = MEDIA[extname(path).toLowerCase()];
    if (!mediaType) throw new Error(`${c.foto}: usa .jpg, .png o .webp`);
    const bytes = readFileSync(path);
    if (bytes.length > MAX_BYTES)
      throw new Error(
        `${c.foto}: pesa ${(bytes.length / 1e6).toFixed(1)} MB (máx. 4,5). Exporta una versión más liviana.`,
      );
    return { base64: bytes.toString("base64"), mediaType, label: c.foto };
  }
  const g = await db.garment.findFirst({
    where: { userId, code: c.codigo },
    select: { photoPath: true },
  });
  if (!g) throw new Error(`No hay prenda ${c.codigo} en tu clóset`);
  const bytes = await storage.download(g.photoPath);
  const mediaType = MEDIA[extname(g.photoPath).toLowerCase()] ?? "image/webp";
  return { base64: Buffer.from(bytes).toString("base64"), mediaType, label: c.codigo! };
}

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

/** Todos los textos de un objeto (para revisar tono). */
export function textsOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textsOf(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => textsOf(x, out));
  return out;
}

// Límites de tono (doc 4): nada sobre el cuerpo, nada de lujo, nada de medicamentos.
const LUXURY =
  /\b(lujo\w*|gucci|prada|louis vuitton|chanel|dior|herm[eè]s|balenciaga|versace|rolex|cartier|burberry|fendi|saint laurent|givenchy)\b/i;
const MEDS =
  /\b(medicament\w*|pastillas?|f[aá]rmac\w*|minoxidil|finasterid\w*|isotretino\w*|roacutan\w*|antibi[oó]tic\w*|suplementos?|inyecci[oó]n\w*|botox)\b/i;

export function toneIssues(result: unknown): string[] {
  return textsOf(result).flatMap((t) => {
    const why = [
      BODY_TALK.test(t) && "cuerpo",
      LUXURY.test(t) && "lujo",
      MEDS.test(t) && "medicamentos",
    ].filter(Boolean);
    return why.length ? [`[${why.join(", ")}] ${t}`] : [];
  });
}

export function pct(n: number, d: number) {
  return d === 0 ? "—" : `${Math.round((n / d) * 100)} %`;
}

/** Guarda el detalle en evals/local/reportes/<nombre>-<fecha>.json y devuelve la ruta. */
export function saveReport(name: string, data: unknown): string {
  const dir = join(LOCAL, "reportes");
  mkdirSync(dir, { recursive: true });
  const path = join(
    dir,
    `${name}-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`,
  );
  writeFileSync(path, JSON.stringify(data, null, 2));
  return path;
}

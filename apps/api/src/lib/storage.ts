import { parseStoragePath } from "@pv/shared";

export interface SignedUpload {
  /** URL completa para subir con PUT (válida 2 h, fijado por Supabase; un solo objeto, sin sobrescribir). */
  signedUploadUrl: string;
  /** Token de la URL, para `supabase.storage.from(bucket).uploadToSignedUrl(path, token, file)`. */
  token: string;
}

export interface StorageClient {
  createSignedUpload(storagePath: string): Promise<SignedUpload>;
  createSignedReadUrl(storagePath: string, expiresInSec: number): Promise<string>;
  /** Firma en bloque (una petición por bucket). Devuelve storagePath → URL; las que fallen no aparecen. */
  createSignedReadUrls(storagePaths: string[], expiresInSec: number): Promise<Map<string, string>>;
  objectExists(storagePath: string): Promise<boolean>;
  /** Bytes de un objeto (lo usa el etiquetado con IA para mandar la foto). */
  download(storagePath: string): Promise<Uint8Array>;
  /** Borra objetos (rutas completas `bucket/userId/...`). Los que no existen se ignoran. */
  deleteObjects(storagePaths: string[]): Promise<void>;
  /** Todos los objetos de un usuario en un bucket (`bucket/userId/...`), recorriendo páginas. */
  listUserObjects(bucket: string, userId: string): Promise<string[]>;
}

/** Cliente de Supabase Storage con la service key. Solo firma rutas `bucket/userId/uuid.ext`. */
export function createSupabaseStorage(opts: {
  supabaseUrl: string;
  serviceKey: string;
}): StorageClient {
  const base = `${opts.supabaseUrl.replace(/\/$/, "")}/storage/v1`;
  const headers = {
    apikey: opts.serviceKey,
    Authorization: `Bearer ${opts.serviceKey}`,
    "Content-Type": "application/json",
  };

  function split(storagePath: string) {
    const p = parseStoragePath(storagePath);
    if (!p) throw new Error(`Ruta de Storage inválida: ${storagePath}`);
    return p;
  }

  async function post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Storage ${path}: HTTP ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  return {
    async createSignedUpload(storagePath) {
      const { bucket, objectPath } = split(storagePath);
      const { url } = await post<{ url: string }>(
        `/object/upload/sign/${bucket}/${objectPath}`,
        {},
      );
      const token = new URL(url, "http://x").searchParams.get("token");
      if (!token) throw new Error("Storage no devolvió token de subida");
      return { signedUploadUrl: `${base}${url}`, token };
    },

    async createSignedReadUrl(storagePath, expiresInSec) {
      const { bucket, objectPath } = split(storagePath);
      const { signedURL } = await post<{ signedURL: string }>(
        `/object/sign/${bucket}/${objectPath}`,
        {
          expiresIn: expiresInSec,
        },
      );
      return `${base}${signedURL}`;
    },

    async createSignedReadUrls(storagePaths, expiresInSec) {
      const byBucket = new Map<string, string[]>();
      for (const sp of new Set(storagePaths)) {
        const { bucket, objectPath } = split(sp);
        byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), objectPath]);
      }
      const out = new Map<string, string>();
      await Promise.all(
        [...byBucket].map(async ([bucket, paths]) => {
          const rows = await post<
            { path: string | null; signedURL: string | null; error: string | null }[]
          >(`/object/sign/${bucket}`, { expiresIn: expiresInSec, paths });
          for (const r of rows) {
            if (r.path && r.signedURL && !r.error)
              out.set(`${bucket}/${r.path}`, `${base}${r.signedURL}`);
          }
        }),
      );
      return out;
    },

    async objectExists(storagePath) {
      const { bucket, objectPath } = split(storagePath);
      const res = await fetch(`${base}/object/info/${bucket}/${objectPath}`, { headers });
      if (res.ok) return true;
      if (res.status === 400 || res.status === 404) return false;
      throw new Error(`Storage info: HTTP ${res.status} ${await res.text()}`);
    },

    async download(storagePath) {
      const { bucket, objectPath } = split(storagePath);
      const res = await fetch(`${base}/object/authenticated/${bucket}/${objectPath}`, {
        headers: { apikey: opts.serviceKey, Authorization: `Bearer ${opts.serviceKey}` },
      });
      if (!res.ok) throw new Error(`Storage download: HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },

    async deleteObjects(storagePaths) {
      const byBucket = new Map<string, string[]>();
      for (const sp of new Set(storagePaths)) {
        const { bucket, objectPath } = split(sp);
        byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), objectPath]);
      }
      await Promise.all(
        [...byBucket].map(async ([bucket, prefixes]) => {
          const res = await fetch(`${base}/object/${bucket}`, {
            method: "DELETE",
            headers,
            body: JSON.stringify({ prefixes }),
          });
          if (!res.ok)
            throw new Error(`Storage delete ${bucket}: HTTP ${res.status} ${await res.text()}`);
        }),
      );
    },

    async listUserObjects(bucket, userId) {
      const out: string[] = [];
      const limit = 1000;
      for (let offset = 0; ; offset += limit) {
        const rows = await post<{ name: string; id: string | null }[]>(`/object/list/${bucket}`, {
          prefix: `${userId}/`,
          limit,
          offset,
          sortBy: { column: "name", order: "asc" },
        });
        // id null = "carpeta"; las rutas de la app no tienen subcarpetas, pero por si acaso no se ignoran en silencio.
        for (const r of rows) {
          if (r.id === null)
            throw new Error(`Subcarpeta inesperada en ${bucket}/${userId}/${r.name}`);
          out.push(`${bucket}/${userId}/${r.name}`);
        }
        if (rows.length < limit) return out;
      }
    },
  };
}

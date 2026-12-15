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
}

/** Cliente de Supabase Storage con la service key. Solo firma rutas `bucket/userId/uuid.ext`. */
export function createSupabaseStorage(opts: { supabaseUrl: string; serviceKey: string }): StorageClient {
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
    const res = await fetch(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Storage ${path}: HTTP ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  return {
    async createSignedUpload(storagePath) {
      const { bucket, objectPath } = split(storagePath);
      const { url } = await post<{ url: string }>(`/object/upload/sign/${bucket}/${objectPath}`, {});
      const token = new URL(url, "http://x").searchParams.get("token");
      if (!token) throw new Error("Storage no devolvió token de subida");
      return { signedUploadUrl: `${base}${url}`, token };
    },

    async createSignedReadUrl(storagePath, expiresInSec) {
      const { bucket, objectPath } = split(storagePath);
      const { signedURL } = await post<{ signedURL: string }>(`/object/sign/${bucket}/${objectPath}`, {
        expiresIn: expiresInSec,
      });
      return `${base}${signedURL}`;
    },
  };
}

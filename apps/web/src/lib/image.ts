import imageCompression from "browser-image-compression";
import { THUMB_MAX_PX } from "@pv/shared";

/**
 * Comprime una foto antes de subirla: 1024 px de lado mayor, WebP de calidad ~0.8.
 * Re-codificar en canvas elimina los metadatos EXIF (incluida la ubicación).
 */
export async function compressPhoto(file: File): Promise<File> {
  return imageCompression(file, {
    maxWidthOrHeight: 1024,
    maxSizeMB: 0.5,
    initialQuality: 0.8,
    fileType: "image/webp",
    useWebWorker: true,
    preserveExif: false,
  });
}

/** Miniatura para la grilla del inventario: 320 px de lado mayor, WebP (~10-20 KB). */
export async function makeThumbnail(file: File): Promise<File> {
  return imageCompression(file, {
    maxWidthOrHeight: THUMB_MAX_PX,
    maxSizeMB: 0.05,
    initialQuality: 0.7,
    fileType: "image/webp",
    useWebWorker: true,
    preserveExif: false,
  });
}

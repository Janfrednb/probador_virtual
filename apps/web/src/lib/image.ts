import imageCompression from "browser-image-compression";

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

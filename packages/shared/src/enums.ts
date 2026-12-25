// Espejo de los enums de Prisma para el frontend (que no importa @prisma/client).
// Si cambias un enum en schema.prisma, cámbialo aquí también.

export const GARMENT_CATEGORIES = [
  "TOP",
  "BOTTOM",
  "DRESS",
  "OUTERWEAR",
  "SHOES",
  "ACCESSORY",
] as const;
export type GarmentCategory = (typeof GARMENT_CATEGORIES)[number];

export const GARMENT_FITS = ["SLIM", "REGULAR", "RELAXED", "BOXY", "OVERSIZE"] as const;
export type GarmentFit = (typeof GARMENT_FITS)[number];

export const GARMENT_STATUSES = [
  "DRAFT",
  "ACTIVE",
  "TO_FIX",
  "TO_SELL",
  "TO_GIVE",
  "SOLD",
  "GIVEN",
] as const;
export type GarmentStatus = (typeof GARMENT_STATUSES)[number];

export const BODY_PHOTO_TYPES = ["BODY_FRONT", "BODY_SIDE", "FACE_FRONT", "FACE_PROFILE"] as const;
export type BodyPhotoType = (typeof BODY_PHOTO_TYPES)[number];

export const OCCASIONS = ["ESTUDIO", "CLIENTES", "SALIDA", "CASUAL", "EVENTO", "DEPORTE"] as const;
export type Occasion = (typeof OCCASIONS)[number];

export const CATEGORY_LABELS: Record<GarmentCategory, string> = {
  TOP: "Camisetas y camisas",
  BOTTOM: "Pantalones",
  DRESS: "Vestidos y enterizos",
  OUTERWEAR: "Chaquetas",
  SHOES: "Zapatos",
  ACCESSORY: "Accesorios",
};

export const STATUS_LABELS: Record<GarmentStatus, string> = {
  DRAFT: "Por confirmar",
  ACTIVE: "Activa",
  TO_FIX: "Para arreglar",
  TO_SELL: "Para vender",
  TO_GIVE: "Para regalar",
  SOLD: "Vendida",
  GIVEN: "Regalada",
};

/** Estados que cuentan como "en el clóset" para armar outfits. */
export const IN_CLOSET_STATUSES: readonly GarmentStatus[] = ["ACTIVE", "TO_FIX"];

export const FIT_LABELS: Record<GarmentFit, string> = {
  SLIM: "Slim",
  REGULAR: "Regular",
  RELAXED: "Relaxed",
  BOXY: "Boxy",
  OVERSIZE: "Oversize",
};

/** Estados que el usuario puede elegir a mano (DRAFT solo lo pone y quita el alta con IA, F2). */
export const SETTABLE_STATUSES = [
  "ACTIVE",
  "TO_FIX",
  "TO_SELL",
  "TO_GIVE",
  "SOLD",
  "GIVEN",
] as const satisfies readonly GarmentStatus[];

/** Salen del inventario activo pero no se borran (historial de outfits, costo por uso). */
export const ARCHIVED_STATUSES = ["SOLD", "GIVEN"] as const satisfies readonly GarmentStatus[];

export const STATUS_HINTS: Record<(typeof SETTABLE_STATUSES)[number], string> = {
  ACTIVE: "La usas y entra en los outfits",
  TO_FIX: "Necesita modistería; sigue en tu clóset",
  TO_SELL: "La vas a vender; ya no se sugiere en outfits",
  TO_GIVE: "La vas a regalar; ya no se sugiere en outfits",
  SOLD: "Sale del inventario; queda en el historial",
  GIVEN: "Sale del inventario; queda en el historial",
};

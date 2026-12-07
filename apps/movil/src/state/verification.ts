export type VehicleType = "MOTORCYCLE" | "BICYCLE" | "ELECTRIC";

export const DOCUMENT_LABELS = {
  NATIONAL_ID: "Documento de identidad",
  DRIVER_LICENSE: "Licencia de conducción",
  SOAT: "SOAT",
  TECH_INSPECTION: "Revisión técnico-mecánica",
  VEHICLE_PHOTO: "Foto del vehículo",
  PROFILE_PHOTO: "Foto de perfil",
} as const;

export type DocumentType = keyof typeof DOCUMENT_LABELS;
export type UploadFile = { uri: string; name: string; type: "image/jpeg" | "image/png" };
export type VehicleInput = {
  type: VehicleType;
  plate?: string;
  soatExpiresOn?: string;
  techExpiresOn?: string;
};

export function requiredDocuments(type: VehicleType): readonly DocumentType[] {
  return type === "MOTORCYCLE"
    ? ["NATIONAL_ID", "DRIVER_LICENSE", "SOAT", "TECH_INSPECTION", "VEHICLE_PHOTO", "PROFILE_PHOTO"]
    : ["NATIONAL_ID", "VEHICLE_PHOTO", "PROFILE_PHOTO"];
}

export function checkDocument(
  mime: string | null | undefined,
  bytes: number | undefined,
): string | null {
  if (mime !== "image/jpeg" && mime !== "image/png") return "Usa una imagen JPEG o PNG.";
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0)
    return "No se pudo comprobar el tamaño de la imagen.";
  if (bytes > 10 * 1024 * 1024) return "La imagen supera 10 MB.";
  return null;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function canSubmitVerification(
  vehicle: VehicleType | null,
  uploaded: Readonly<Partial<Record<DocumentType, boolean>>>,
): boolean {
  return vehicle !== null && requiredDocuments(vehicle).every((doc) => uploaded[doc] === true);
}

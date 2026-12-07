import { ProxyError } from "./api-client";
import { sanitizeUserFacingMessage } from "./legal-consents";

export type CourierVehicleType = "MOTORCYCLE" | "BICYCLE" | "ELECTRIC";

export const COURIER_ELECTRIC_CATEGORY_OPTIONS = [
  ["ELECTRIC_BICYCLE", "Bicicleta eléctrica"],
  ["ELECTRIC_KICKSCOOTER", "Patineta eléctrica"],
  ["ELECTRIC_MOPED", "Ciclomotor eléctrico"],
  ["OTHER_ELECTRIC", "Otro eléctrico o clase por confirmar"],
] as const;
export type CourierElectricCategory = (typeof COURIER_ELECTRIC_CATEGORY_OPTIONS)[number][0];

export type CourierDocumentType =
  "NATIONAL_ID" | "DRIVER_LICENSE" | "SOAT" | "TECH_INSPECTION" | "VEHICLE_PHOTO" | "PROFILE_PHOTO";

export type CourierDocumentStatus = "MISSING" | "UPLOADED" | "ACCEPTED" | "REJECTED" | "EXPIRED";

export type UploadedCourierDocument = {
  id: string;
  type: CourierDocumentType;
  status: Exclude<CourierDocumentStatus, "MISSING">;
  mimeType: string;
  byteSize: number;
  declaredExpiresOn?: string | null;
  fileName?: string;
};

export type SavedCourierVehicle = {
  id: string;
  type: CourierVehicleType;
  plate: string | null;
  status: "ACTIVE";
  soatExpiresOn?: string | null;
  techExpiresOn?: string | null;
};

export type CourierDocumentSpec = {
  type: CourierDocumentType;
  label: string;
  helper: string;
  usesDeclaredExpiry: boolean;
  expiryLabel?: string;
  /** Solo en fotos: con `capture` el móvil abre la cámara y no deja elegir un PDF guardado. */
  capture?: "user" | "environment";
};

export const MAX_COURIER_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_FILE_ACCEPT = "image/jpeg,image/png,application/pdf";
export const ALLOWED_COURIER_DOCUMENT_MIMES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "application/pdf",
]);

export const VERIFICATION_PENDING_MESSAGE =
  "Recibimos tu solicitud. Un revisor de DOMIGOO la revisará.";
export const NOT_APPROVED_FOR_OFFERS_MESSAGE = "Aún no estás aprobado para recibir ofertas.";
export const COURIER_VEHICLE_LOCKED_MESSAGE = "Para cambiar de vehículo contacta a DOMIGOO";
export const COURIER_DOC_CONSENT_REQUIRED_MESSAGE =
  "Antes de subir tus documentos debes aceptar la autorización de tratamiento de documentos de verificación.";

export const COURIER_VEHICLE_OPTIONS: ReadonlyArray<{
  type: CourierVehicleType;
  label: string;
  helper: string;
}> = [
  {
    type: "MOTORCYCLE",
    label: "Moto",
    helper: "Requiere placa, SOAT, técnico-mecánica y 6 documentos.",
  },
  {
    type: "BICYCLE",
    label: "Bicicleta",
    helper: "Solo requiere cédula, foto de perfil y foto del vehículo.",
  },
  {
    type: "ELECTRIC",
    label: "Vehículo eléctrico",
    helper:
      "Declara la categoría para revisión. No se habilita para repartir hasta verificar los requisitos.",
  },
];

export function courierVehicleTypeLabel(type: CourierVehicleType): string {
  const found = COURIER_VEHICLE_OPTIONS.find((item) => item.type === type);
  return found ? found.label : "Moto";
}

const MOTORCYCLE_DOCUMENT_SPECS: readonly CourierDocumentSpec[] = [
  {
    type: "NATIONAL_ID",
    label: "Cédula de ciudadanía o documento de identidad",
    helper: "Foto nítida o PDF legible de tu documento.",
    usesDeclaredExpiry: false,
  },
  {
    type: "DRIVER_LICENSE",
    label: "Licencia de conducción",
    helper: "Licencia vigente para motocicleta.",
    usesDeclaredExpiry: true,
    expiryLabel: "Vencimiento de la licencia (opcional)",
  },
  {
    type: "SOAT",
    label: "SOAT vigente",
    helper: "Póliza SOAT vigente de la motocicleta.",
    usesDeclaredExpiry: true,
    expiryLabel: "Vencimiento del SOAT",
  },
  {
    type: "TECH_INSPECTION",
    label: "Revisión técnico-mecánica",
    helper: "Certificado vigente de revisión técnico-mecánica.",
    usesDeclaredExpiry: true,
    expiryLabel: "Vencimiento de la técnico-mecánica",
  },
  {
    type: "VEHICLE_PHOTO",
    label: "Foto de la moto",
    helper: "Foto clara de la motocicleta donde se distinga el vehículo.",
    usesDeclaredExpiry: false,
    capture: "environment",
  },
  {
    type: "PROFILE_PHOTO",
    label: "Foto de perfil",
    helper: "Foto reciente de tu rostro con buena iluminación.",
    usesDeclaredExpiry: false,
    capture: "user",
  },
];

const NON_MOTOR_DOCUMENT_SPECS: readonly CourierDocumentSpec[] = [
  {
    type: "NATIONAL_ID",
    label: "Cédula de ciudadanía o documento de identidad",
    helper: "Foto nítida o PDF legible de tu documento.",
    usesDeclaredExpiry: false,
  },
  {
    type: "PROFILE_PHOTO",
    label: "Foto de perfil",
    helper: "Foto reciente de tu rostro con buena iluminación.",
    usesDeclaredExpiry: false,
    capture: "user",
  },
  {
    type: "VEHICLE_PHOTO",
    label: "Foto del vehículo",
    helper: "Foto clara de tu bicicleta o vehículo eléctrico.",
    usesDeclaredExpiry: false,
    capture: "environment",
  },
];

export function requiredDocumentsForVehicle(
  vehicleType: CourierVehicleType,
): readonly CourierDocumentSpec[] {
  return vehicleType === "MOTORCYCLE" ? MOTORCYCLE_DOCUMENT_SPECS : NON_MOTOR_DOCUMENT_SPECS;
}

const DOCUMENT_STATUS_LABELS: Readonly<Record<CourierDocumentStatus, string>> = {
  MISSING: "Falta",
  UPLOADED: "Subido",
  ACCEPTED: "Aceptado",
  REJECTED: "Rechazado",
  EXPIRED: "Vencido",
};

export function courierDocumentStatusLabel(status: string | null | undefined): string {
  if (!status) {
    return DOCUMENT_STATUS_LABELS.MISSING;
  }
  if (status in DOCUMENT_STATUS_LABELS) {
    return DOCUMENT_STATUS_LABELS[status as CourierDocumentStatus];
  }
  return DOCUMENT_STATUS_LABELS.UPLOADED;
}

export function normalizeUploadedDocumentStatus(
  status: unknown,
): Exclude<CourierDocumentStatus, "MISSING"> {
  if (
    status === "UPLOADED" ||
    status === "ACCEPTED" ||
    status === "REJECTED" ||
    status === "EXPIRED"
  ) {
    return status;
  }
  return "UPLOADED";
}

export function normalizeMotorcyclePlate(raw: string): string | null {
  const plate = raw.toUpperCase().replaceAll(/[\s-]/g, "");
  if (!/^[A-Z0-9]{5,6}$/.test(plate)) {
    return null;
  }
  return plate;
}

export function isValidIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return false;
  }
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

export type VehiclePayload =
  | { type: "MOTORCYCLE"; plate: string; soatExpiresOn: string; techExpiresOn: string }
  | { type: "BICYCLE" }
  | { type: "ELECTRIC"; declaredElectricCategory: CourierElectricCategory };

export function validateVehicleForm(input: {
  type: CourierVehicleType;
  declaredElectricCategory?: unknown;
  plate: string;
  soatExpiresOn: string;
  techExpiresOn: string;
}): { ok: true; payload: VehiclePayload } | { ok: false; message: string } {
  if (input.type === "ELECTRIC") {
    const match = COURIER_ELECTRIC_CATEGORY_OPTIONS.find(
      ([value]) => value === input.declaredElectricCategory,
    );
    return match
      ? { ok: true, payload: { type: "ELECTRIC", declaredElectricCategory: match[0] } }
      : {
          ok: false,
          message:
            "Elige la categoría eléctrica. Si no la conoces, selecciona clase por confirmar.",
        };
  }
  if (input.type === "BICYCLE") {
    return { ok: true, payload: { type: "BICYCLE" } };
  }
  const plate = normalizeMotorcyclePlate(input.plate);
  if (plate === null) {
    return {
      ok: false,
      message: "Ingresa una placa válida de 5 o 6 caracteres (ej.: ABC12D).",
    };
  }
  if (!isValidIsoDate(input.soatExpiresOn)) {
    return {
      ok: false,
      message: "Ingresa una fecha válida de vencimiento del SOAT (ej.: 2027-06-15).",
    };
  }
  if (!isValidIsoDate(input.techExpiresOn)) {
    return {
      ok: false,
      message: "Ingresa una fecha válida de vencimiento de la técnico-mecánica (ej.: 2027-06-15).",
    };
  }
  return {
    ok: true,
    payload: {
      type: "MOTORCYCLE",
      plate,
      soatExpiresOn: input.soatExpiresOn,
      techExpiresOn: input.techExpiresOn,
    },
  };
}

export type FileCandidate = {
  name: string;
  type: string;
  size: number;
};

function inferMimeFromFilename(name: string): string | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith(".pdf")) {
    return "application/pdf";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  return null;
}

export function validateCourierDocumentFile(
  file: FileCandidate | null | undefined,
): { ok: true; mimeType: string } | { ok: false; message: string } {
  if (!file || file.size <= 0) {
    return { ok: false, message: "Selecciona un archivo válido para subir." };
  }
  if (file.size > MAX_COURIER_DOCUMENT_BYTES) {
    return { ok: false, message: "El archivo supera 10 MB" };
  }
  const normalizedType = file.type.trim().toLowerCase();
  const effectiveMime = normalizedType || inferMimeFromFilename(file.name) || "";
  if (!ALLOWED_COURIER_DOCUMENT_MIMES.has(effectiveMime)) {
    return { ok: false, message: "Tipo de archivo no permitido" };
  }
  return { ok: true, mimeType: effectiveMime };
}

export function countUploadedRequiredDocuments(
  vehicleType: CourierVehicleType,
  documents: Partial<Record<CourierDocumentType, UploadedCourierDocument>>,
): { uploaded: number; total: number; missing: CourierDocumentSpec[] } {
  const required = requiredDocumentsForVehicle(vehicleType);
  const missing: CourierDocumentSpec[] = [];
  for (const spec of required) {
    const existing = documents[spec.type];
    const ready =
      existing !== undefined && (existing.status === "UPLOADED" || existing.status === "ACCEPTED");
    if (!ready) {
      missing.push(spec);
    }
  }
  return {
    uploaded: required.length - missing.length,
    total: required.length,
    missing,
  };
}

export function canSubmitVerification(input: {
  courierId: string;
  vehicleSaved: boolean;
  vehicleType: CourierVehicleType;
  documents: Partial<Record<CourierDocumentType, UploadedCourierDocument>>;
}): boolean {
  if (!input.courierId.trim() || !input.vehicleSaved) {
    return false;
  }
  const progress = countUploadedRequiredDocuments(input.vehicleType, input.documents);
  return progress.total > 0 && progress.missing.length === 0;
}

export function isMissingDocumentStorageConsentError(err: unknown): boolean {
  if (!(err instanceof ProxyError) || err.status !== 422) {
    return false;
  }
  const lower = err.message.toLowerCase();
  return lower.includes("consentimiento de documentos");
}

export function isVehicleLockedApiError(err: unknown): boolean {
  if (!(err instanceof ProxyError) || err.status !== 422) {
    return false;
  }
  return err.message.toLowerCase().includes("contacta a domigoo");
}

export function mapCourierOnboardingApiError(err: unknown, fallback: string): string {
  if (err instanceof ProxyError) {
    if (err.status === 413) {
      return "El archivo supera 10 MB";
    }
    if (err.status === 401) {
      return "Tu sesión expiró. Inicia sesión nuevamente.";
    }
    if (err.status === 404) {
      return "Primero guarda tus datos básicos de perfil para continuar.";
    }
    return sanitizeUserFacingMessage(err.message, fallback);
  }
  if (err instanceof Error) {
    return sanitizeUserFacingMessage(err.message, fallback);
  }
  return fallback;
}

export type VerificationSubmitResponse = {
  id?: string;
  status?: string;
  missing?: string[];
  observations?: string[];
  failedRules?: string[];
};

const RULE_OBSERVATION_LABELS: Readonly<Record<string, string>> = {
  REQUIRED_DOCUMENTS: "Faltan documentos obligatorios por subir.",
  FILE_BOUNDS: "Alguno de los archivos no cumple el formato (JPEG, PNG o PDF) o supera 10 MB.",
  VEHICLE_TYPE_ALLOWED:
    "El vehículo debe estar habilitado para reparto. Una categoría eléctrica declarada requiere verificación adicional.",
  PLATE_UNIQUE: "La placa ingresada ya está registrada en otro vehículo activo.",
  SOAT_VALID: "La fecha de vencimiento del SOAT debe ser posterior a hoy.",
  TECH_VALID: "La fecha de vencimiento de la técnico-mecánica debe ser posterior a hoy.",
  IDENTITY_UNIQUE: "El número de documento ya está asociado a otra cuenta.",
};

const DOC_TYPE_PLAIN_LABELS: Readonly<Record<string, string>> = {
  NATIONAL_ID: "Cédula de ciudadanía o documento de identidad",
  DRIVER_LICENSE: "Licencia de conducción",
  SOAT: "SOAT vigente",
  TECH_INSPECTION: "Revisión técnico-mecánica",
  VEHICLE_PHOTO: "Foto del vehículo",
  PROFILE_PHOTO: "Foto de perfil",
};

export type VerificationSubmitOutcome = {
  kind: "pending" | "needs_changes";
  message: string;
  observations: string[];
};

export function describeVerificationSubmitOutcome(
  response: VerificationSubmitResponse,
  vehicleType: CourierVehicleType,
): VerificationSubmitOutcome {
  if (response.status === "PENDING_HUMAN") {
    return {
      kind: "pending",
      message: VERIFICATION_PENDING_MESSAGE,
      observations: [],
    };
  }

  const observations: string[] = [];
  if (Array.isArray(response.observations)) {
    for (const item of response.observations) {
      if (typeof item === "string" && item.trim()) {
        observations.push(sanitizeUserFacingMessage(item, "Revisa los datos y archivos enviados."));
      }
    }
  }
  if (Array.isArray(response.missing)) {
    for (const docCode of response.missing) {
      const label = DOC_TYPE_PLAIN_LABELS[docCode];
      if (label) {
        observations.push(`Falta subir: ${label}.`);
      }
    }
  }
  if (Array.isArray(response.failedRules)) {
    for (const ruleCode of response.failedRules) {
      const label = RULE_OBSERVATION_LABELS[ruleCode];
      if (label) {
        observations.push(label);
      }
    }
  }

  if (observations.length === 0) {
    if (vehicleType === "MOTORCYCLE") {
      observations.push(
        "Verifica que los 6 documentos obligatorios estén cargados en formato PDF, JPEG o PNG (máximo 10 MB).",
        "Confirma que la placa no esté repetida y que las fechas de SOAT y técnico-mecánica estén vigentes (posteriores a hoy).",
      );
    } else {
      observations.push(
        "Verifica que tu cédula, foto de perfil y foto del vehículo estén cargadas en formato PDF, JPEG o PNG (máximo 10 MB).",
        "Confirma que tu vehículo esté guardado correctamente antes de reenviar.",
      );
    }
  }

  return {
    kind: "needs_changes",
    message: "Tu solicitud requiere ajustes antes de pasar a revisión.",
    observations,
  };
}

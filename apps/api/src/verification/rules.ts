import { electricVehicleReview } from "../couriers/vehicle-classification.js";
import { ALLOWED_DOCUMENT_MIMES, MAX_DOCUMENT_BYTES } from "../storage/object-storage.js";

export const VEHICLE_TYPES = ["MOTORCYCLE", "BICYCLE", "ELECTRIC"] as const;

export type VehicleType = (typeof VEHICLE_TYPES)[number];

export function isVehicleType(value: unknown): value is VehicleType {
  return VEHICLE_TYPES.some((item) => item === value);
}

export const RULE_CODES = [
  "REQUIRED_DOCUMENTS",
  "FILE_BOUNDS",
  "VEHICLE_TYPE_ALLOWED",
  "VEHICLE_MOTORCYCLE",
  "PLATE_UNIQUE",
  "SOAT_VALID",
  "TECH_VALID",
  "IDENTITY_UNIQUE",
] as const;

export type RuleCode = (typeof RULE_CODES)[number];

export const RULE_CODE_LABELS: Record<RuleCode, string> = {
  REQUIRED_DOCUMENTS: "Documentos obligatorios completos",
  FILE_BOUNDS: "Formato y tamaño de archivos válidos",
  VEHICLE_TYPE_ALLOWED:
    "Vehículo activo de tipo habilitado para operación comercial (moto o bicicleta convencional)",
  VEHICLE_MOTORCYCLE: "Vehículo activo tipo motocicleta (histórico)",
  PLATE_UNIQUE: "Placa única entre vehículos activos",
  SOAT_VALID: "SOAT vigente",
  TECH_VALID: "Revisión tecnomecánica vigente",
  IDENTITY_UNIQUE: "Documento de identidad único",
};

export function ruleCodeLabel(code: string): string {
  return code in RULE_CODE_LABELS ? RULE_CODE_LABELS[code as RuleCode] : code;
}

export type RuleCheck = {
  code: RuleCode;
  outcome: "PASS" | "FAIL" | "NOT_APPLICABLE";
  detail: Record<string, unknown>;
};

export type RuleDocument = {
  type: string;
  mimeType: string;
  byteSize: number;
  status: string;
};

export type RuleVehicle = {
  type: string;
  plate: string | null;
  status: string;
  soatExpiresOn: string | null;
  declaredElectricCategory?: string | null;
  techExpiresOn: string | null;
};

export type RuleFacts = {
  documents: RuleDocument[];
  vehicle: RuleVehicle | null;
  otherActivePlate: boolean;
  otherIdentity: boolean;
  today: string;
};

const MOTORCYCLE_REQUIRED_DOCUMENTS = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
] as const;

const NON_MOTOR_REQUIRED_DOCUMENTS = ["NATIONAL_ID", "PROFILE_PHOTO", "VEHICLE_PHOTO"] as const;

export function requiredDocuments(vehicleType: string | null | undefined): readonly string[] {
  if (vehicleType === "BICYCLE" || vehicleType === "ELECTRIC") {
    return NON_MOTOR_REQUIRED_DOCUMENTS;
  }
  return MOTORCYCLE_REQUIRED_DOCUMENTS;
}

// Los mismos tipos que acepta la carga (detectDocumentMime): PDF, JPEG y PNG.
const ALLOWED_MIME: ReadonlySet<string> = new Set<string>(ALLOWED_DOCUMENT_MIMES);

export function evaluateRules(facts: RuleFacts): RuleCheck[] {
  const present = facts.documents.filter(
    (document) => document.status === "UPLOADED" || document.status === "ACCEPTED",
  );
  const presentTypes = new Set(present.map((document) => document.type));
  const vehicle = facts.vehicle;
  const required = requiredDocuments(vehicle?.type);
  const missing = required.filter((type) => !presentTypes.has(type));
  const isMotorcycle = vehicle !== null && vehicle.type === "MOTORCYCLE";

  return [
    check(
      "REQUIRED_DOCUMENTS",
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length === 0 ? {} : { missing },
    ),
    fileBounds(present),
    check(
      "VEHICLE_TYPE_ALLOWED",
      vehicle !== null &&
        vehicle.status === "ACTIVE" &&
        isVehicleType(vehicle.type) &&
        vehicle.type !== "ELECTRIC"
        ? "PASS"
        : "FAIL",
      vehicle?.type === "ELECTRIC" ? electricVehicleReview(vehicle.declaredElectricCategory) : {},
    ),
    !isMotorcycle
      ? check("PLATE_UNIQUE", "NOT_APPLICABLE", {})
      : check(
          "PLATE_UNIQUE",
          vehicle.plate === null || facts.otherActivePlate ? "FAIL" : "PASS",
          {},
        ),
    isMotorcycle
      ? dateCheck("SOAT_VALID", vehicle.soatExpiresOn, facts.today)
      : check("SOAT_VALID", "NOT_APPLICABLE", {}),
    isMotorcycle
      ? dateCheck("TECH_VALID", vehicle.techExpiresOn, facts.today)
      : check("TECH_VALID", "NOT_APPLICABLE", {}),
    check("IDENTITY_UNIQUE", facts.otherIdentity ? "FAIL" : "PASS", {}),
  ];
}

export function decideCase(checks: RuleCheck[]): "NEEDS_CHANGES" | "PENDING_HUMAN" {
  return checks.some((item) => item.outcome === "FAIL") ? "NEEDS_CHANGES" : "PENDING_HUMAN";
}

export function todayInBogota(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function fileBounds(documents: RuleDocument[]): RuleCheck {
  if (documents.length === 0) {
    return check("FILE_BOUNDS", "NOT_APPLICABLE", {});
  }
  const invalid = documents.filter(
    (document) =>
      !ALLOWED_MIME.has(document.mimeType) ||
      document.byteSize <= 0 ||
      document.byteSize > MAX_DOCUMENT_BYTES,
  );
  return check(
    "FILE_BOUNDS",
    invalid.length === 0 ? "PASS" : "FAIL",
    invalid.length === 0 ? {} : { invalid: invalid.map((document) => document.type) },
  );
}

function dateCheck(
  code: "SOAT_VALID" | "TECH_VALID",
  expiresOn: string | null | undefined,
  today: string,
): RuleCheck {
  if (expiresOn === undefined || expiresOn === null) {
    return check(code, "FAIL", { expiresOn: null, today });
  }
  return check(code, expiresOn > today ? "PASS" : "FAIL", { expiresOn, today });
}

function check(
  code: RuleCode,
  outcome: RuleCheck["outcome"],
  detail: Record<string, unknown>,
): RuleCheck {
  return { code, outcome, detail };
}

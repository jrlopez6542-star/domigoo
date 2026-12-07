import type { AccountRole } from "./role-session";

export const PUBLIC_LEGAL_KINDS = [
  "TERMS",
  "TERMS_RESTAURANT",
  "TERMS_COURIER",
  "PRIVACY_POLICY",
  "PRIVACY_NOTICE",
  "DATA_PROCESSING_AUTH",
  "DOCUMENT_PROCESSING",
  "GEOLOCATION_CONSENT",
  "ORDER_CONTACT_NOTICE",
] as const;
export type PublicLegalKind = (typeof PUBLIC_LEGAL_KINDS)[number];

export type LegalVersion = {
  id: string;
  kind: PublicLegalKind;
  version: string;
  contentHash: string;
  effectiveFrom: string;
};
export type PublishedLegalDocument = LegalVersion & { content: string };

export function isPublicLegalKind(value: string): value is PublicLegalKind {
  return PUBLIC_LEGAL_KINDS.some((kind) => kind === value);
}

export function readLegalVersion(value: unknown, kind: PublicLegalKind): LegalVersion | null {
  if (typeof value !== "object" || value === null) return null;
  const doc = value as Record<string, unknown>;
  const { id, version, contentHash, effectiveFrom } = doc;
  if (
    doc["kind"] !== kind ||
    typeof id !== "string" ||
    id.length === 0 ||
    typeof version !== "string" ||
    version.trim().length === 0 ||
    typeof contentHash !== "string" ||
    !/^[a-f0-9]{64}$/i.test(contentHash) ||
    typeof effectiveFrom !== "string"
  )
    return null;
  const time = Date.parse(effectiveFrom);
  if (!Number.isFinite(time) || time > Date.now()) return null;
  return { id, kind, version, contentHash, effectiveFrom };
}

export function readPublishedLegalDocument(
  value: unknown,
  kind: PublicLegalKind,
): PublishedLegalDocument | null {
  const version = readLegalVersion(value, kind);
  if (version === null || typeof value !== "object" || value === null) return null;
  const { content, status } = value as Record<string, unknown>;
  // Status is not sent by the current-only API, but reject any explicit nonpublic status.
  if (
    (status !== undefined && status !== "PUBLISHED") ||
    typeof content !== "string" ||
    content.trim().length === 0
  )
    return null;
  return { ...version, content };
}

export const LEGAL_READ_PATH: Readonly<Record<PublicLegalKind, string>> = {
  TERMS: "/legal/terminos",
  TERMS_RESTAURANT: "/legal/restaurantes",
  TERMS_COURIER: "/legal/domiciliarios",
  PRIVACY_POLICY: "/privacidad",
  PRIVACY_NOTICE: "/legal/privacidad",
  DATA_PROCESSING_AUTH: "/legal/autorizacion",
  DOCUMENT_PROCESSING: "/legal/verificacion",
  GEOLOCATION_CONSENT: "/legal/geolocalizacion",
  ORDER_CONTACT_NOTICE: "/legal/contacto",
};

export function legalReadLink(doc: LegalVersion): string {
  return `${LEGAL_READ_PATH[doc.kind]}?documento=${encodeURIComponent(doc.id)}`;
}

export function termsKindForRole(
  role: AccountRole,
): "TERMS" | "TERMS_RESTAURANT" | "TERMS_COURIER" {
  return role === "RESTAURANT"
    ? "TERMS_RESTAURANT"
    : role === "COURIER"
      ? "TERMS_COURIER"
      : "TERMS";
}

export function requiredPublicRegistrationKinds(role: AccountRole): PublicLegalKind[] {
  return [
    termsKindForRole(role),
    "DATA_PROCESSING_AUTH",
    ...(role === "COURIER" ? (["DOCUMENT_PROCESSING"] as const) : []),
  ];
}

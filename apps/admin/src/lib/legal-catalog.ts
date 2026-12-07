export const LEGAL_ACCESS_LABEL = {
  PUBLICO: "Público tras aprobación",
  INDIVIDUAL: "Individual",
  INTERNO: "Interno",
} as const;

export const LEGAL_KIND_LABEL = {
  PRIVACY_POLICY: "Política de tratamiento de datos",
  DATA_PROCESSING_AUTH: "Autorización de tratamiento de datos",
  TERMS: "Términos generales",
  TERMS_RESTAURANT: "Términos de restaurantes",
  TERMS_COURIER: "Términos de domiciliarios",
  PRIVACY_NOTICE: "Aviso de privacidad",
  DOCUMENT_PROCESSING: "Tratamiento de documentos",
  GEOLOCATION_CONSENT: "Autorización de geolocalización",
  ORDER_CONTACT_NOTICE: "Aviso de contacto por pedido",
  MARKETING_CONSENT: "Consentimiento de mercadeo",
} as const;

export type LegalCatalogItem = {
  code: string;
  title: string;
  access: keyof typeof LEGAL_ACCESS_LABEL;
};

export type CurrentLegalVersion = {
  kind: keyof typeof LEGAL_KIND_LABEL;
  version: string;
};

export type HistoryLegalVersion = CurrentLegalVersion & {
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  effectiveFrom: string | null;
  current: boolean;
};

export type LegalCatalog = {
  package: {
    version: "1.0";
    status: "NO_VIGENTE";
    documents: LegalCatalogItem[];
  };
  current: { state: "AVAILABLE"; documents: CurrentLegalVersion[] } | { state: "UNAVAILABLE" };
  history:
    | { state: "AVAILABLE"; documents: HistoryLegalVersion[]; truncated: boolean }
    | { state: "UNAVAILABLE" };
};

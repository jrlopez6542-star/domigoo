export const LEGAL_DOCUMENT_KINDS = [
  "PRIVACY_NOTICE",
  "PRIVACY_POLICY",
  "DATA_PROCESSING_AUTH",
  "TERMS",
  "GEOLOCATION_CONSENT",
  "DOCUMENT_PROCESSING",
  "TERMS_RESTAURANT",
  "TERMS_COURIER",
  "MARKETING_CONSENT",
  "ORDER_CONTACT_NOTICE",
] as const;

export type LegalDocumentKind = (typeof LEGAL_DOCUMENT_KINDS)[number];

export const LEGAL_DOCUMENT_STATUSES = ["DRAFT", "PUBLISHED", "RETIRED"] as const;

export type LegalDocumentStatus = (typeof LEGAL_DOCUMENT_STATUSES)[number];

export const CONSENT_PURPOSES = [
  "ACCOUNT",
  "TERMS_ACCEPTANCE",
  "GEOLOCATION",
  "DOCUMENT_STORAGE",
  "ORDER_CONTACT",
  "MARKETING",
  "INTERNATIONAL_TRANSMISSION",
] as const;

export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

/** Alias de compatibilidad: todos los propósitos de ConsentPurpose están mapeados (D19 P1). */
export type MappedConsentPurpose = ConsentPurpose;

export const LEGAL_DOCUMENT_NOT_CURRENT_CODE = "LEGAL_DOCUMENT_NOT_CURRENT";
export const LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE = "LEGAL_DOCUMENT_HAS_DRAFT_MARKERS";
export const LEGAL_DOCUMENT_NOT_DRAFT_CODE = "LEGAL_DOCUMENT_NOT_DRAFT";

/**
 * Mapa único, explícito y completo propósito -> tipo de documento legal (D19 P1 + P2).
 * MARKETING se separa a MARKETING_CONSENT y ORDER_CONTACT a ORDER_CONTACT_NOTICE.
 */
export const PURPOSE_TO_LEGAL_DOCUMENT_KIND: Readonly<Record<ConsentPurpose, LegalDocumentKind>> = {
  TERMS_ACCEPTANCE: "TERMS",
  ACCOUNT: "PRIVACY_NOTICE",
  GEOLOCATION: "GEOLOCATION_CONSENT",
  DOCUMENT_STORAGE: "DOCUMENT_PROCESSING",
  MARKETING: "MARKETING_CONSENT",
  ORDER_CONTACT: "ORDER_CONTACT_NOTICE",
  // ORDEN 044: la transmisión internacional se informa en la Autorización (PRIVACY_NOTICE, punto
  // común 5) pero se acepta con su propia casilla y su propio registro de consentimiento.
  INTERNATIONAL_TRANSMISSION: "PRIVACY_NOTICE",
};

export type PrivacyPurposeRequirement = "OBLIGATORIA" | "OPCIONAL";

export type PrivacyPurposeMatrixRow = {
  purpose: ConsentPurpose;
  legalDocumentKind: LegalDocumentKind;
  personalData: string;
  requirement: PrivacyPurposeRequirement;
  legalBasis: string;
  controllerAndRecipients: string;
  evidenceRetained: string;
};

/**
 * Matriz P1 de finalidades de tratamiento de datos personales (D19 P1).
 * Fuente única compartida entre código, pruebas y documentación operativa.
 * Todas las filas marcan el fundamento jurídico como PENDIENTE revisión jurídica.
 */
export const PRIVACY_PURPOSE_MATRIX: readonly PrivacyPurposeMatrixRow[] = [
  {
    purpose: "TERMS_ACCEPTANCE",
    legalDocumentKind: "TERMS",
    personalData:
      "Identificador de cuenta (correo o celular E.164), rol de uso e historial operativo básico.",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Aceptación expresa de Términos y Condiciones de la plataforma (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO (operación local en Tocancipá). Destinatarios: operación interna de soporte y cumplimiento.",
    evidenceRetained:
      "Registro inmutable en consent_records (userId, legalDocumentId, purpose, channel, grantedAt, ip, userAgent) vinculado a copia inmutable y sha256 en legal_documents.",
  },
  {
    purpose: "ACCOUNT",
    legalDocumentKind: "PRIVACY_NOTICE",
    personalData:
      "Correo electrónico y/o número celular E.164, contraseña con hash criptográfico, sesiones y estado de cuenta.",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Autorización previa, expresa e informada para tratamiento de datos de cuenta (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO. Destinatarios: infraestructura de autenticación, soporte y seguridad/habeas data.",
    evidenceRetained:
      "Registro inmutable en consent_records vinculado a versión PUBLISHED vigente de PRIVACY_NOTICE (id, sha256, fecha/hora, canal, IP y User-Agent).",
  },
  {
    purpose: "GEOLOCATION",
    legalDocumentKind: "GEOLOCATION_CONSENT",
    personalData:
      "Ubicación geográfica (coordenadas de disponibilidad y pings en servicio activo de domiciliarios).",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Autorización expresa y revocable de geolocalización para despacho por cercanía en Tocancipá (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO. Destinatarios: motor de despacho local y seguimiento operativo del domicilio.",
    evidenceRetained:
      "Registro inmutable en consent_records con revocatoria trazable (revokedAt) y paso automático a OFFLINE al revocar.",
  },
  {
    purpose: "DOCUMENT_STORAGE",
    legalDocumentKind: "DOCUMENT_PROCESSING",
    personalData:
      "Documento de identidad, licencia de conducción, SOAT, revisión tecnomecánica y fotografías de perfil/vehículo del domiciliario.",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Autorización expresa para tratamiento de documentos de verificación de domiciliarios; la calificación de la foto de perfil como dato sensible depende de si se trata con medios que permitan identificación unívoca (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO. Destinatarios: revisores autorizados (REVIEWER/SUPERADMIN) y almacenamiento privado de objetos.",
    evidenceRetained:
      "Registro inmutable en consent_records vinculado a DOCUMENT_PROCESSING vigente más decisiones auditadas en verification_decisions y audit_logs.",
  },
  {
    purpose: "MARKETING",
    legalDocumentKind: "MARKETING_CONSENT",
    personalData:
      "Correo electrónico o número celular de contacto y preferencia de comunicaciones comerciales.",
    requirement: "OPCIONAL",
    legalBasis:
      "Autorización independiente, opcional y revocable para comunicaciones comerciales (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO. Destinatarios: canal de comunicaciones comerciales de DOMIGOO (sin cesión a terceros no autorizados).",
    evidenceRetained:
      "Registro independiente en consent_records vinculado a MARKETING_CONSENT PUBLISHED vigente (con revokedAt al retirar autorización).",
  },
  {
    purpose: "ORDER_CONTACT",
    legalDocumentKind: "ORDER_CONTACT_NOTICE",
    personalData:
      "Nombre del destinatario, teléfono celular de contacto y dirección de entrega del domicilio registrado por el restaurante.",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Aviso y autorización de contacto operativo de entrega y enlace de seguimiento (PENDIENTE revisión jurídica).",
    controllerAndRecipients:
      "Responsable: DOMIGOO y restaurante que registra el envío. Destinatarios: domiciliario asignado mientras la entrega esté activa y soporte operativo.",
    evidenceRetained:
      "Por pedido (ORDEN 041): declaración obligatoria del restaurante al publicar la solicitud, en order_customer_data_declarations (pedido, sucursal, usuario que declara, versión de la declaración, ORDER_CONTACT_NOTICE vigente si está publicado, canal WHATSAPP, fecha/hora, IP y User-Agent). El restaurante es responsable de los datos de su cliente. El consentimiento de cuenta en consent_records sigue bloqueado salvo versión PUBLISHED vigente de ORDER_CONTACT_NOTICE; anonimización disponible vía habeas data.",
  },
  {
    purpose: "INTERNATIONAL_TRANSMISSION",
    legalDocumentKind: "PRIVACY_NOTICE",
    personalData:
      "Datos necesarios de cuenta y operación para infraestructura; categorías, destinos y acceso por verificar antes de publicar.",
    requirement: "OBLIGATORIA",
    legalBasis:
      "Evidencia separada exigida en el registro candidato; no sustituye un contrato de transmisión conforme ni define el mecanismo de transferencia. (PENDIENTE revisión jurídica del flujo).",
    controllerAndRecipients:
      "Responsable: DOMIGOO. Destinatarios y funciones según inventario y evidencia contractual efectiva.",
    evidenceRetained:
      "Registro propio en consent_records (purpose INTERNATIONAL_TRANSMISSION) vinculado a la versión PUBLISHED vigente de PRIVACY_NOTICE, separado del registro ACCOUNT.",
  },
];

export function expectedLegalDocumentKindForPurpose(purpose: string): LegalDocumentKind | null {
  if (Object.prototype.hasOwnProperty.call(PURPOSE_TO_LEGAL_DOCUMENT_KIND, purpose)) {
    return PURPOSE_TO_LEGAL_DOCUMENT_KIND[purpose as ConsentPurpose];
  }
  return null;
}

const DRAFT_MARKER_REGEX = /\[\s*pendiente|\bborrador\b|\bdraft\b|\btodo\b/i;

/**
 * Impide publicar documentos cuyo contenido contenga marcadores de borrador
 * ("[PENDIENTE", "BORRADOR", "DRAFT", "TODO"), sin distinguir mayúsculas/minúsculas.
 */
export function hasLegalDocumentDraftMarkers(content: string): boolean {
  return DRAFT_MARKER_REGEX.test(content) || /\bno\s+vigente\s+p[uú]blicamente\b/iu.test(content);
}

/**
 * Regla única de vigencia en SQL (D19 P5):
 * - status = 'PUBLISHED'
 * - effectiveFrom IS NOT NULL y effectiveFrom <= now()
 * - Más reciente por effectiveFrom DESC, publishedAt DESC, desempate determinístico por id DESC.
 * DRAFT y RETIRED nunca son vigentes.
 */
export const CURRENT_LEGAL_DOCUMENT_WHERE_SQL = `status = 'PUBLISHED'::"LegalDocumentStatus" AND "effectiveFrom" IS NOT NULL AND "effectiveFrom" <= now()`;

export const CURRENT_LEGAL_DOCUMENT_ORDER_BY = `"effectiveFrom" DESC, "publishedAt" DESC, id DESC`;

export const SELECT_ALL_CURRENT_LEGAL_DOCUMENTS_SQL = `SELECT DISTINCT ON (kind) id, kind::text AS kind, version, "contentHash"
FROM legal_documents
WHERE ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
ORDER BY kind, ${CURRENT_LEGAL_DOCUMENT_ORDER_BY}`;

export const SELECT_CURRENT_LEGAL_DOCUMENT_BY_KIND_SQL = `SELECT id, kind::text AS kind, version, "contentHash"
FROM legal_documents
WHERE kind = $1::"LegalDocumentKind"
  AND ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
ORDER BY ${CURRENT_LEGAL_DOCUMENT_ORDER_BY}
LIMIT 1`;

export function renderPrivacyPurposeMatrixMarkdown(): string {
  const lines: string[] = [
    "# Matriz de finalidades de tratamiento de datos personales (D19 P1)",
    "",
    "> **Estado: Pendiente de revisión jurídica final.** Este documento resume la estructura técnica del modelo de consentimientos en DOMIGOO y NO sustituye ni constituye textos legales publicados.",
    "",
    "| Finalidad (`ConsentPurpose`) | Tipo de documento (`LegalDocumentKind`) | Datos personales involucrados | Carácter | Mecanismo / fundamento | Responsable y destinatarios | Evidencia conservada |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of PRIVACY_PURPOSE_MATRIX) {
    lines.push(
      `| \`${row.purpose}\` | \`${row.legalDocumentKind}\` | ${row.personalData} | ${row.requirement} | ${row.legalBasis} | ${row.controllerAndRecipients} | ${row.evidenceRetained} |`,
    );
  }
  lines.push(
    "",
    "## Notas operativas (P2 y P5)",
    "",
    "- **P1 (separación de finalidades y tipos)**: se agregan `TERMS_RESTAURANT`, `TERMS_COURIER`, `MARKETING_CONSENT` y `ORDER_CONTACT_NOTICE` sin eliminar ni renombrar los tipos existentes (`TERMS`, `PRIVACY_NOTICE`, `GEOLOCATION_CONSENT`, `DOCUMENT_PROCESSING`). `MARKETING` apunta ahora a `MARKETING_CONSENT` y `ORDER_CONTACT` a `ORDER_CONTACT_NOTICE`; las aceptaciones históricas previas se conservan intactas.",
    "- **P2 (bloqueo estricto de `ORDER_CONTACT` y `MARKETING`)**: toda creación de consentimiento con `purpose` igual a `ORDER_CONTACT` o `MARKETING` valida dentro de la misma transacción, antes de cualquier escritura, que el `legalDocumentId` corresponda al tipo esperado, esté en estado `PUBLISHED` y sea la versión vigente (`effectiveFrom <= now()`). En caso contrario responde HTTP `422` con código `LEGAL_DOCUMENT_NOT_CURRENT` y cero filas escritas.",
    "- **ORDEN 044 (casillas separadas)**: el registro guarda un consentimiento por finalidad: `TERMS_ACCEPTANCE` (términos), `ACCOUNT` (autorización de tratamiento de la sección del rol), `INTERNATIONAL_TRANSMISSION` (transmisión internacional, casilla propia), `DOCUMENT_STORAGE` (solo domiciliarios) y `MARKETING` (opcional, sin marcar por defecto). Ninguna casilla viene marcada.",
    "- **ORDEN 042 (WhatsApp público de la sucursal)**: no es un `ConsentPurpose` de cuenta; la autorización expresa para publicar el número se guarda en `branch_public_phone_authorizations` (sucursal, número, versión de la declaración, quién, cuándo y revocación). El directorio solo muestra números con autorización activa.",
    "- **P5 (ciclo de vida `DRAFT` / `PUBLISHED` / `RETIRED` y publicación segura)**: `legal_documents` incorpora `status` (con `DEFAULT 'DRAFT'`, dejando toda fila heredada en `DRAFT` con `effectiveFrom = NULL`) y `effectiveFrom`. Solo `PUBLISHED` con `effectiveFrom <= now()` cuenta como vigente (`DRAFT` y `RETIRED` nunca aparecen en `GET /v1/legal-documents/current` y ningún flujo autopublica ni acepta contra un `DRAFT`). Solo `SUPERADMIN` puede crear borradores (`DRAFT` por defecto) y publicarlos explícitamente (`DRAFT -> PUBLISHED`), con auditoría y bloqueo automático (`422 LEGAL_DOCUMENT_HAS_DRAFT_MARKERS`) si el contenido incluye marcadores de borrador (`[PENDIENTE`, `BORRADOR`, `DRAFT`, `TODO`). Las filas heredadas en `DRAFT` pueden retirarse (`DRAFT -> RETIRED`) sin alterar contenido, hash, versión, tipo ni fechas.",
    "",
  );
  return lines.join("\n");
}

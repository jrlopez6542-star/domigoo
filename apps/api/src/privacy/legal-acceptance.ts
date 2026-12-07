import { createHash } from "node:crypto";
import {
  hasLegalDocumentDraftMarkers,
  CURRENT_LEGAL_DOCUMENT_ORDER_BY,
  CURRENT_LEGAL_DOCUMENT_WHERE_SQL,
} from "./legal-documents.js";

export const PUBLIC_LEGAL_KINDS = [
  "PRIVACY_POLICY",
  "PRIVACY_NOTICE",
  "DATA_PROCESSING_AUTH",
  "TERMS",
  "TERMS_RESTAURANT",
  "TERMS_COURIER",
  "GEOLOCATION_CONSENT",
  "DOCUMENT_PROCESSING",
  "ORDER_CONTACT_NOTICE",
] as const;
export type PublicLegalKind = (typeof PUBLIC_LEGAL_KINDS)[number];
export const ACCEPTANCE_ROLES = ["CUSTOMER", "RESTAURANT", "COURIER"] as const;
export type AcceptanceRole = (typeof ACCEPTANCE_ROLES)[number];
export const ACCEPTANCE_PURPOSES = [
  "TERMS_ACCEPTANCE",
  "ACCOUNT",
  "INTERNATIONAL_TRANSMISSION",
  "DOCUMENT_STORAGE",
] as const;
export type AcceptancePurpose = (typeof ACCEPTANCE_PURPOSES)[number];
export type DocumentMetadata = {
  id: string;
  kind: PublicLegalKind;
  version: string;
  contentHash: string;
  effectiveFrom: Date;
};
type PublicDocument = DocumentMetadata & { content: string };
type Queryable = {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- Mirrors the pg Pool query contract.
  query: <T extends Record<string, unknown>>(
    sql: string,
    parameters: unknown[],
  ) => Promise<{ rows: T[] }>;
};
const ROLE_CTE = `roles(role) AS (
  SELECT 'RESTAURANT' WHERE EXISTS (
    SELECT 1 FROM restaurant_memberships
     WHERE "userId" = $1 AND status = 'ACTIVE' AND role IN ('OWNER','MANAGER','OPERATOR')
  )
  UNION ALL SELECT 'COURIER' WHERE EXISTS (SELECT 1 FROM couriers WHERE "userId" = $1)
  UNION ALL SELECT 'CUSTOMER' WHERE NOT EXISTS (SELECT 1 FROM couriers WHERE "userId" = $1)
    AND NOT EXISTS (SELECT 1 FROM restaurant_memberships
      WHERE "userId" = $1 AND status = 'ACTIVE' AND role IN ('OWNER','MANAGER','OPERATOR'))
)`;
const POLICY_CTES = `${ROLE_CTE}, needed AS (
 SELECT role, 'TERMS_ACCEPTANCE' AS purpose,
   CASE role WHEN 'RESTAURANT' THEN 'TERMS_RESTAURANT' WHEN 'COURIER' THEN 'TERMS_COURIER' ELSE 'TERMS' END AS kind FROM roles
 UNION ALL SELECT role, 'ACCOUNT', 'DATA_PROCESSING_AUTH' FROM roles
 UNION ALL SELECT role, 'INTERNATIONAL_TRANSMISSION', 'DATA_PROCESSING_AUTH' FROM roles
 UNION ALL SELECT role, 'DOCUMENT_STORAGE', 'DOCUMENT_PROCESSING' FROM roles WHERE role = 'COURIER'
)`;
const EXACT_DOC = `SELECT id, kind, version, "contentHash", "effectiveFrom" FROM (
  SELECT id, kind::text AS kind, version, "contentHash", "effectiveFrom", content
  FROM legal_documents WHERE kind::text = needed.kind AND ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
  ORDER BY ${CURRENT_LEGAL_DOCUMENT_ORDER_BY} LIMIT 1
) newest WHERE btrim(content) <> ''
  AND encode(sha256(convert_to(content, 'UTF8')), 'hex') = "contentHash"
  AND content !~* 'no[[:space:]]+vigente[[:space:]]+p(u|ú)blicamente'
  AND content !~* '(\\[[[:space:]]*PENDIENTE|\\m(BORRADOR|DRAFT|TODO)\\M)'`;

export async function findPublicLegalDocument(
  db: Queryable,
  kind: PublicLegalKind,
): Promise<PublicDocument | null> {
  const result = await db.query<PublicDocument>(
    `SELECT id, kind::text AS kind, version, "contentHash", content, "effectiveFrom"
     FROM legal_documents WHERE kind::text = $1 AND ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
     ORDER BY ${CURRENT_LEGAL_DOCUMENT_ORDER_BY} LIMIT 1`,
    [kind],
  );
  const doc = result.rows[0];
  if (
    !doc ||
    typeof doc.content !== "string" ||
    doc.content.trim() === "" ||
    hasLegalDocumentDraftMarkers(doc.content) ||
    createHash("sha256").update(doc.content).digest("hex") !== doc.contentHash
  )
    return null;
  return doc;
}

export async function listLegalAcceptance(db: Queryable, userId: string) {
  const result = await db.query<{
    role: AcceptanceRole;
    purpose: AcceptancePurpose;
    kind: PublicLegalKind;
    current: DocumentMetadata | null;
    accepted: boolean;
  }>(
    `WITH ${POLICY_CTES}
    SELECT needed.role, needed.purpose, needed.kind,
      CASE WHEN doc.id IS NULL THEN NULL ELSE to_jsonb(doc) END AS "current",
      EXISTS (SELECT 1 FROM consent_records c WHERE c."userId" = $1
        AND c."legalDocumentId" = doc.id AND c.purpose::text = needed.purpose AND c."revokedAt" IS NULL) AS accepted
    FROM needed LEFT JOIN LATERAL (${EXACT_DOC}) doc ON true
    ORDER BY needed.role, needed.purpose`,
    [userId],
  );
  return result.rows;
}

export async function recordLegalAcceptance(
  db: Queryable,
  input: {
    userId: string;
    role: AcceptanceRole;
    purpose: AcceptancePurpose;
    legalDocumentId: string;
    channel: "WEB" | "MOBILE";
    ip?: string;
    userAgent?: string;
  },
) {
  const result = await db.query<{
    allowed: boolean;
    currentId: string | null;
    id: string | null;
    legalDocumentId: string | null;
  }>(
    `WITH ${POLICY_CTES},
    target AS (SELECT doc.id FROM needed
       JOIN LATERAL (${EXACT_DOC}) doc ON true WHERE needed.role = $2 AND needed.purpose = $3),
    existing AS (
       SELECT c.id, c."legalDocumentId" FROM consent_records c JOIN target ON target.id = c."legalDocumentId"
       WHERE c."userId" = $1 AND c.purpose::text = $3 AND c."revokedAt" IS NULL AND target.id::text = $4
       ORDER BY c."grantedAt" DESC, c.id DESC LIMIT 1
    ), saved AS (
       INSERT INTO consent_records
           (id, "userId", "legalDocumentId", purpose, channel, "grantedAt", ip, "userAgent")
       SELECT gen_random_uuid(), $1, target.id, $3::text::"ConsentPurpose", $5::"ConsentChannel", now(), $6, $7
         FROM target WHERE target.id::text = $4 AND NOT EXISTS (SELECT 1 FROM existing)
       RETURNING id, "legalDocumentId"
    ), evidence AS (SELECT * FROM saved UNION ALL SELECT * FROM existing)
    SELECT EXISTS (SELECT 1 FROM needed WHERE role = $2 AND purpose = $3) AS allowed,
      (SELECT id FROM target) AS "currentId", (SELECT id FROM evidence) AS id,
      (SELECT "legalDocumentId" FROM evidence) AS "legalDocumentId"`,
    [
      input.userId,
      input.role,
      input.purpose,
      input.legalDocumentId,
      input.channel,
      input.ip ?? null,
      input.userAgent ?? null,
    ],
  );
  return result.rows[0];
}

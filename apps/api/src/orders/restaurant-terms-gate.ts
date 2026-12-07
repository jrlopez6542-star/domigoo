import { UnprocessableEntityException } from "@nestjs/common";
import {
  CURRENT_LEGAL_DOCUMENT_ORDER_BY,
  CURRENT_LEGAL_DOCUMENT_WHERE_SQL,
} from "../privacy/legal-documents.js";
import type { CustomerDataDeclarationMeta } from "./customer-data-declaration.js";

/**
 * Only called after checking the authenticated actor's own active restaurant membership in the
 * locked draft query. New dispatch requires the latest published role-specific terms, when
 * activated. Keep legacy generic terms historical; don't allow them to satisfy this gate.
 */
export async function requireRestaurantTerms(
  client: { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> },
  input: {
    userId: string;
    acceptedDocumentId: string | undefined;
    meta: CustomerDataDeclarationMeta;
  },
): Promise<void> {
  const result = await client.query(
    `WITH role_doc AS (
      SELECT id
      FROM legal_documents
      WHERE kind = 'TERMS_RESTAURANT' AND ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
      ORDER BY ${CURRENT_LEGAL_DOCUMENT_ORDER_BY}
      LIMIT 1
    ), accepted AS (
      SELECT 1 FROM consent_records c JOIN role_doc d ON c."legalDocumentId" = d.id
      WHERE c."userId" = $1 AND c.purpose = 'TERMS_ACCEPTANCE' AND c."revokedAt" IS NULL
    ), recorded AS (
      INSERT INTO consent_records
        (id, "userId", "legalDocumentId", purpose, channel, "grantedAt", ip, "userAgent")
      SELECT gen_random_uuid(), $1, d.id, 'TERMS_ACCEPTANCE', 'WEB', now(), $3, $4
      FROM role_doc d
      WHERE d.id::text = $2 AND NOT EXISTS (SELECT 1 FROM accepted)
      RETURNING id
    )
    SELECT (SELECT id FROM role_doc) AS "documentId",
           (EXISTS (SELECT 1 FROM accepted) OR EXISTS (SELECT 1 FROM recorded)) AS "accepted"`,
    [
      input.userId,
      input.acceptedDocumentId ?? null,
      input.meta.ip ?? null,
      input.meta.userAgent ?? null,
    ],
  );
  const evidence = result.rows[0] as { documentId: string | null; accepted: boolean } | undefined;
  if (evidence === undefined) {
    throw new Error("No fue posible comprobar los términos aplicables al restaurante");
  }
  if (evidence.documentId !== null && !evidence.accepted) {
    throw new UnprocessableEntityException({
      code: "RESTAURANT_TERMS_ACCEPTANCE_REQUIRED",
      currentLegalDocumentId: evidence.documentId,
      message: "Consulta y acepta los términos vigentes de restaurantes antes de publicar.",
    });
  }
}

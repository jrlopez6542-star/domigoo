import { UnprocessableEntityException } from "@nestjs/common";
import {
  LEGAL_DOCUMENT_NOT_CURRENT_CODE,
  SELECT_CURRENT_LEGAL_DOCUMENT_BY_KIND_SQL,
} from "../privacy/legal-documents.js";

/**
 * ORDEN 041 (L4-B): declaración del restaurante, por pedido, de que informó al cliente y obtuvo su
 * autorización antes de cargar sus datos en DOMIGOO. El restaurante es responsable de los datos de
 * sus clientes (modelo de roles de la revisión jurídica L4, PC-02 / B-02). DOMIGOO solo guarda la
 * evidencia: no contacta al cliente ni cambia el modelo de negocio.
 */
export const CUSTOMER_DATA_DECLARATION_FIELD = "customerDataDeclaration";

export type CustomerContactNoticeReference = { id: string; version: string; contentHash: string };

export function readCustomerContactNoticeReference(
  body: unknown,
): CustomerContactNoticeReference | null {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>)["customerContactNotice"];
  if (typeof value !== "object" || value === null) return null;
  const { id, version, contentHash } = value as Record<string, unknown>;
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    typeof version !== "string" ||
    version.length === 0 ||
    version.length > 100 ||
    typeof contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(contentHash)
  )
    return null;
  return { id, version, contentHash };
}

export const CUSTOMER_DATA_DECLARATION_REQUIRED_CODE = "CUSTOMER_DATA_DECLARATION_REQUIRED";

export const CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE =
  "Debes declarar que informaste al cliente por WhatsApp y que obtuviste su autorización para compartir su nombre, teléfono y dirección con DOMIGOO y con el domiciliario.";

/**
 * Versión del texto de la declaración que ve el restaurante. Si cambia el texto de la casilla en la
 * web, hay que subir esta versión para que la evidencia distinga qué se declaró.
 */
export const CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION = "legal-implement-001-v2";

export type CustomerDataDeclarationMeta = {
  ip?: string;
  userAgent?: string;
  presentedNotice?: CustomerContactNoticeReference;
};

/** Solo `true` literal cuenta como declaración. Cualquier otro valor (ausente, "true", 1) no. */
export function hasCustomerDataDeclaration(body: unknown): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  return (body as Record<string, unknown>)[CUSTOMER_DATA_DECLARATION_FIELD] === true;
}

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
};

/**
 * Guarda la evidencia dentro de la misma transacción de publicación (atómica con el cambio de
 * estado). Sin ORDER_CONTACT_NOTICE PUBLICADO y vigente el pedido no se publica.
 * La fila es una declaración del restaurante; no constituye consentimiento del titular.
 */
export async function recordCustomerDataDeclaration(
  client: Queryable,
  input: {
    orderId: string;
    branchId: string;
    userId: string;
    meta: CustomerDataDeclarationMeta;
  },
): Promise<void> {
  const notice = await client.query(SELECT_CURRENT_LEGAL_DOCUMENT_BY_KIND_SQL, [
    "ORDER_CONTACT_NOTICE",
  ]);
  const noticeRow = notice.rows[0] as CustomerContactNoticeReference | undefined;
  const shown = input.meta.presentedNotice;
  if (
    !noticeRow ||
    !shown ||
    shown.id !== noticeRow.id ||
    shown.version !== noticeRow.version ||
    shown.contentHash !== noticeRow.contentHash
  ) {
    throw new UnprocessableEntityException({
      code: LEGAL_DOCUMENT_NOT_CURRENT_CODE,
      message:
        "Revisa el aviso vigente de contacto y vuelve a obtener la autorización del cliente antes de publicar.",
    });
  }
  await client.query(
    `INSERT INTO order_customer_data_declarations (
       id, "orderId", "branchId", "declaredById", "noticeLegalDocumentId", "statementVersion",
       channel, "declaredAt", ip, "userAgent"
     ) VALUES (
       gen_random_uuid(), $1, $2, $3, $4, $5, 'WHATSAPP'::"CustomerNoticeChannel", now(), $6, $7
     )`,
    [
      input.orderId,
      input.branchId,
      input.userId,
      noticeRow.id,
      CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION,
      input.meta.ip ?? null,
      input.meta.userAgent ?? null,
    ],
  );
}

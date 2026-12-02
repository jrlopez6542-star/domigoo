import { SELECT_CURRENT_LEGAL_DOCUMENT_BY_KIND_SQL } from "../privacy/legal-documents.js";

/**
 * ORDEN 041 (L4-B): declaración del restaurante, por pedido, de que informó al cliente y obtuvo su
 * autorización antes de cargar sus datos en DOMIGOO. El restaurante es responsable de los datos de
 * sus clientes (modelo de roles de la revisión jurídica L4, PC-02 / B-02). DOMIGOO solo guarda la
 * evidencia: no contacta al cliente ni cambia el modelo de negocio.
 */
export const CUSTOMER_DATA_DECLARATION_FIELD = "customerDataDeclaration";

export const CUSTOMER_DATA_DECLARATION_REQUIRED_CODE = "CUSTOMER_DATA_DECLARATION_REQUIRED";

export const CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE =
  "Debes declarar que informaste al cliente por WhatsApp y que obtuviste su autorización para compartir su nombre, teléfono y dirección con DOMIGOO y con el domiciliario.";

/**
 * Versión del texto de la declaración que ve el restaurante. Si cambia el texto de la casilla en la
 * web, hay que subir esta versión para que la evidencia distinga qué se declaró.
 */
export const CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION = "l4b-041-v1";

export type CustomerDataDeclarationMeta = {
  ip?: string;
  userAgent?: string;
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
 * estado). Enlaza el ORDER_CONTACT_NOTICE PUBLICADO y vigente si existe; si no existe (hoy sigue en
 * borrador, decisión L2a), queda nulo. Nunca se enlaza un borrador.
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
  const noticeRow = notice.rows[0] as { id: string } | undefined;
  const noticeId = noticeRow?.id ?? null;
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
      noticeId,
      CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION,
      input.meta.ip ?? null,
      input.meta.userAgent ?? null,
    ],
  );
}

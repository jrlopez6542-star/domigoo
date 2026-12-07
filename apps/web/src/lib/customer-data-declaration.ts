export const CUSTOMER_DATA_DECLARATION_FIELD = "customerDataDeclaration";
export const CUSTOMER_DATA_DECLARATION_REQUIRED_CODE = "CUSTOMER_DATA_DECLARATION_REQUIRED";

export const CUSTOMER_DATA_DECLARATION_LABEL =
  "Declaro que compartí este aviso vigente con el cliente por WhatsApp y obtuve su autorización afirmativa específica para compartir sus datos y coordinar este domicilio. Conservo la evidencia previa, que mi declaración aquí no reemplaza.";

export const CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE =
  "Antes de publicar, revisa el aviso vigente, obtén la autorización del cliente y marca la declaración.";

export type PresentedLegalNotice = {
  id: string;
  kind: string;
  version: string;
  content: string;
  contentHash: string;
};

export function readPresentedLegalNotice(
  value: unknown,
  kind: string,
): PresentedLegalNotice | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const { id, version, content, contentHash } = record;
  if (
    record["kind"] !== kind ||
    typeof id !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    typeof version !== "string" ||
    version.length === 0 ||
    version.length > 100 ||
    typeof content !== "string" ||
    content.trim().length === 0 ||
    typeof contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(contentHash)
  )
    return null;
  return { id, kind, version, content, contentHash };
}

export function withCustomerDataDeclaration<T extends Record<string, unknown>>(
  payload: T,
  declared: boolean,
  notice: PresentedLegalNotice | null,
):
  | (T & {
      customerDataDeclaration: true;
      customerContactNotice: Pick<PresentedLegalNotice, "id" | "version" | "contentHash">;
    })
  | null {
  if (!declared || notice?.kind !== "ORDER_CONTACT_NOTICE") return null;
  const { id, version, contentHash } = notice;
  return {
    ...payload,
    customerDataDeclaration: true,
    customerContactNotice: { id, version, contentHash },
  };
}

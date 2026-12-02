/**
 * ORDEN 041 (L4-B): declaración por pedido del restaurante sobre los datos del cliente.
 *
 * DOMIGOO no cobra ni recibe dinero: el cliente pide por WhatsApp al restaurante, y solo el
 * restaurante crea el domicilio. El restaurante es responsable de los datos de su cliente (nombre,
 * teléfono y dirección) y declara, en cada publicación, que los obtuvo lícitamente y que le avisó
 * por WhatsApp que los compartirá con DOMIGOO y con el domiciliario para la entrega. La API exige
 * `customerDataDeclaration: true` (422 `CUSTOMER_DATA_DECLARATION_REQUIRED` si falta) y guarda la
 * constancia (quién, cuándo, sucursal, versión del aviso, canal WHATSAPP).
 */
export const CUSTOMER_DATA_DECLARATION_FIELD = "customerDataDeclaration";
export const CUSTOMER_DATA_DECLARATION_REQUIRED_CODE = "CUSTOMER_DATA_DECLARATION_REQUIRED";

export const CUSTOMER_DATA_DECLARATION_LABEL =
  "Declaro que obtuve los datos de este cliente de forma lícita y que le informé por WhatsApp que los compartiremos con DOMIGOO y con el domiciliario solo para hacer esta entrega. Como restaurante, soy responsable de los datos de mis clientes. (Obligatorio)";

export const CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE =
  "Para publicar el domicilio marca la declaración sobre los datos del cliente.";

/** Solo un `true` literal cuenta como declaración; nunca se envía marcada por defecto. */
export function withCustomerDataDeclaration<T extends Record<string, unknown>>(
  payload: T,
  declared: boolean,
): (T & { customerDataDeclaration: true }) | null {
  if (!declared) {
    return null;
  }
  return { ...payload, customerDataDeclaration: true };
}

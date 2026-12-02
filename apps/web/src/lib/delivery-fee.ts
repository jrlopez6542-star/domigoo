/**
 * ORDEN 040 (L4-A): la tarifa publicada es el valor MÍNIMO del domicilio. El restaurante registra el
 * valor acordado entre el cliente y el domiciliario: igual o mayor a la mínima, nunca menor.
 * DOMIGOO solo lo registra; no lo cobra ni lo recauda. La API vuelve a validar al publicar.
 */

export const MAX_DELIVERY_FEE_COP = 2_147_483_647;

export const DELIVERY_FEE_NOT_QUOTED_HINT =
  "Cotiza primero para ver la tarifa mínima publicada de esta entrega.";

export const DELIVERY_FEE_MONEY_NOTE =
  "DOMIGOO solo registra este valor. No cobra ni recibe dinero: el cliente paga el domicilio directamente al domiciliario.";

export function formatCop(value: number): string {
  return `$${value.toLocaleString("es-CO")} COP`;
}

export function parseDeliveryFee(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value <= MAX_DELIVERY_FEE_COP ? value : null;
}

export function deliveryFeeHint(minimumFeeCop: number | null): string {
  if (minimumFeeCop === null) {
    return DELIVERY_FEE_NOT_QUOTED_HINT;
  }
  return `Tarifa mínima publicada: ${formatCop(minimumFeeCop)}. Registra el valor acordado con el cliente y el domiciliario: igual o mayor a la mínima, nunca menor.`;
}

/** Devuelve el mensaje de error en español, o null si el valor es válido. */
export function validateAgreedDeliveryFee(
  raw: string,
  minimumFeeCop: number | null,
): string | null {
  const fee = parseDeliveryFee(raw);
  if (fee === null) {
    return "Escribe el valor acordado del domicilio en pesos enteros, sin puntos ni signos.";
  }
  if (minimumFeeCop !== null && fee < minimumFeeCop) {
    return `El valor del domicilio (${formatCop(fee)}) no puede ser menor a la tarifa mínima publicada (${formatCop(minimumFeeCop)}). Registra un valor igual o mayor.`;
  }
  return null;
}

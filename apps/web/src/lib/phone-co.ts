/**
 * Normalización compartida de teléfonos colombianos (+57) para enlaces `wa.me` y `tel:`.
 * Reutilizada por seguimiento de pedidos (ORDEN 053) y entrega del domiciliario (ORDEN 056).
 */

/**
 * Normaliza un teléfono colombiano a 12 dígitos iniciando en `57` (para el path de `https://wa.me/<dígitos>`):
 * - `+57` seguido de 10 dígitos (con o sin espacios/guiones) -> `57<10 dígitos>`
 * - `57` seguido de 10 dígitos (con o sin espacios/guiones) -> `57<10 dígitos>`
 * - 10 dígitos móviles iniciando en `3` (con o sin espacios/guiones) -> `57<10 dígitos>`
 * Cualquier otro formato o valor ausente devuelve `null`.
 */
export function normalizeColombianWhatsAppPhone(phone: string | null | undefined): string | null {
  if (typeof phone !== "string") {
    return null;
  }
  const trimmed = phone.trim();
  if (!trimmed || !/^\+?[\d\s-]+$/.test(trimmed)) {
    return null;
  }
  const compact = trimmed.replace(/[\s-]+/g, "");
  if (compact.startsWith("+")) {
    const match = /^\+57(\d{10})$/.exec(compact);
    return match?.[1] ? `57${match[1]}` : null;
  }
  const withCountry = /^57(\d{10})$/.exec(compact);
  if (withCountry?.[1]) {
    return `57${withCountry[1]}`;
  }
  const localMobile = /^(3\d{9})$/.exec(compact);
  if (localMobile?.[1]) {
    return `57${localMobile[1]}`;
  }
  return null;
}

/**
 * Devuelve el número normalizado en formato E.164 (`+57XXXXXXXXXX`) o `null` si no es válido.
 */
export function normalizeColombianPhoneE164(phone: string | null | undefined): string | null {
  const digits = normalizeColombianWhatsAppPhone(phone);
  return digits !== null ? `+${digits}` : null;
}

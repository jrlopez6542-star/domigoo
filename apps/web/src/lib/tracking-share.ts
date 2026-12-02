/**
 * ORDEN 053 (t304u): helpers puros para construir la URL absoluta de seguimiento y el enlace
 * `wa.me` que abre WhatsApp en el dispositivo del restaurante. DOMIGOO nunca envía mensajes.
 *
 * No se fija ningún dominio ni variable de entorno: el origen proviene siempre de la página
 * abierta por el restaurante (`window.location.origin`).
 */

export function buildAbsoluteTrackingUrl(origin: string, token: string): string {
  const normalizedOrigin = origin.trim().replace(/\/+$/, "");
  const trimmedToken = token.trim();
  if (!normalizedOrigin || !trimmedToken) {
    return "";
  }
  return `${normalizedOrigin}/tracking/${encodeURIComponent(trimmedToken)}`;
}

/**
 * Normaliza un teléfono colombiano para el path de `https://wa.me/<dígitos>`:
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

export function resolveTrackingShareBusinessName(input: {
  restaurantName?: string | null | undefined;
  branchName?: string | null | undefined;
}): string | null {
  const restaurant = input.restaurantName?.trim() ?? "";
  if (restaurant) {
    return restaurant;
  }
  const branch = input.branchName?.trim() ?? "";
  if (branch) {
    return branch;
  }
  return null;
}

export function buildTrackingWhatsAppMessage(
  trackingUrl: string,
  businessName?: string | null,
): string {
  const trimmedUrl = trackingUrl.trim();
  const trimmedName = businessName?.trim() ?? "";
  if (trimmedName) {
    return `Hola, sigue tu pedido de ${trimmedName} aquí: ${trimmedUrl}`;
  }
  return `Hola, sigue tu pedido aquí: ${trimmedUrl}`;
}

export function buildTrackingWhatsAppUrl(input: {
  trackingUrl: string;
  customerPhone?: string | null | undefined;
  businessName?: string | null | undefined;
}): string {
  const message = buildTrackingWhatsAppMessage(input.trackingUrl, input.businessName);
  const encodedText = encodeURIComponent(message);
  const normalizedPhone = normalizeColombianWhatsAppPhone(input.customerPhone);
  if (normalizedPhone !== null) {
    return `https://wa.me/${normalizedPhone}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

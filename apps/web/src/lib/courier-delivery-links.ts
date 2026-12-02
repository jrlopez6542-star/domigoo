import { normalizeColombianPhoneE164, normalizeColombianWhatsAppPhone } from "./phone-co";
import { TERMINAL_ORDER_STATUSES } from "./portal-helpers";

/**
 * ORDEN 056: helpers puros para la pantalla de entrega del domiciliario web:
 * - Enlaces `tel:`, `wa.me` y Google Maps sin clave de API.
 * - Visibilidad por estado del pedido.
 * - Validación y mensajes de cancelación previa a recogida.
 */

export const COURIER_PRE_PICKUP_STATUSES = new Set(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"]);

export const COURIER_CANCEL_MAX_REASON_LENGTH = 200;

export const COURIER_CANCEL_SUCCESS_MESSAGE = "Soltaste el pedido. El restaurante será avisado.";

export const COURIER_CANCEL_ALREADY_PICKED_UP_MESSAGE =
  "Ya recogiste el pedido; no se puede cancelar. Si hay un problema, repórtalo.";

export function canCourierSeePickupActions(status: string): boolean {
  return COURIER_PRE_PICKUP_STATUSES.has(status);
}

export function canCourierSeeDropoffActions(status: string): boolean {
  if (!status || status === "DRAFT" || status === "SEEKING_COURIER") {
    return false;
  }
  return !TERMINAL_ORDER_STATUSES.has(status);
}

export function canCourierCancelOrder(status: string): boolean {
  return COURIER_PRE_PICKUP_STATUSES.has(status);
}

export function buildTelHref(phone: string | null | undefined): string | null {
  const e164 = normalizeColombianPhoneE164(phone);
  return e164 !== null ? `tel:${e164}` : null;
}

export function buildCourierWhatsAppMessage(referenceCode?: string | null): string {
  const ref = referenceCode?.trim() ?? "";
  if (ref) {
    return `Hola, soy el domiciliario de DOMIGOO del pedido ${ref}`;
  }
  return "Hola, soy el domiciliario de DOMIGOO";
}

export function buildCourierWhatsAppHref(
  phone: string | null | undefined,
  referenceCode?: string | null,
): string | null {
  const normalizedDigits = normalizeColombianWhatsAppPhone(phone);
  if (normalizedDigits === null) {
    return null;
  }
  const encodedText = encodeURIComponent(buildCourierWhatsAppMessage(referenceCode));
  return `https://wa.me/${normalizedDigits}?text=${encodedText}`;
}

export function buildGoogleMapsDirectionsHref(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): string | null {
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${String(latitude)},${String(longitude)}&travelmode=driving`;
}

export function formatPickupHeading(
  restaurantName?: string | null,
  branchName?: string | null,
): string {
  const restaurant = restaurantName?.trim() ?? "";
  const branch = branchName?.trim() ?? "";
  if (restaurant && branch) {
    return restaurant.toLowerCase() === branch.toLowerCase()
      ? restaurant
      : `${restaurant} · ${branch}`;
  }
  return restaurant || branch || "Restaurante por confirmar";
}

export function validateCourierCancelReason(
  raw: string,
): { ok: true; reason: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      message: "Escribe un motivo breve para soltar el pedido.",
    };
  }
  if (trimmed.length > COURIER_CANCEL_MAX_REASON_LENGTH) {
    return {
      ok: false,
      message: `El motivo puede tener máximo ${String(COURIER_CANCEL_MAX_REASON_LENGTH)} caracteres.`,
    };
  }
  return { ok: true, reason: trimmed };
}

export function resolveCourierCancelError(err: unknown): string {
  if (err instanceof Error && "status" in err && (err as { status?: unknown }).status === 422) {
    return COURIER_CANCEL_ALREADY_PICKED_UP_MESSAGE;
  }
  return "No pudimos cancelar el pedido en este momento. Intenta de nuevo.";
}

import type { CourierOrderState } from "../api/client";

export const LOCATION_INTERVAL_MS = 30_000;

export function shouldShareLocation(state: {
  foreground: boolean;
  consent: boolean;
  permission: boolean;
  available: boolean;
  activeOrder: boolean;
}): boolean {
  return (
    state.foreground && state.consent && state.permission && (state.available || state.activeOrder)
  );
}

function nationalPhone(phone: string | null | undefined): string | null {
  if (!phone || !/^\+?[\d ()-]+$/.test(phone.trim())) return null;
  const digits = phone.replace(/\D/g, "");
  const international = phone.trim().startsWith("+") || digits.length === 12;
  if (international && (!digits.startsWith("57") || digits.length !== 12)) return null;
  const national = international ? digits.slice(2) : digits;
  return /^[36]\d{9}$/.test(national) ? national : null;
}

export function colombianPhone(phone: string | null | undefined): string | null {
  const national = nationalPhone(phone);
  return national?.startsWith("3") ? `57${national}` : null;
}

export function contactLinks(
  phone: string | null | undefined,
): { tel: string; whatsapp: string | null } | null {
  const national = nationalPhone(phone);
  if (!national) return null;
  const mobile = colombianPhone(phone);
  return { tel: `tel:+57${national}`, whatsapp: mobile ? `https://wa.me/${mobile}` : null };
}

export function mapsDirections(lat?: number, lng?: number): string | null {
  if (
    lat === undefined ||
    lng === undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  )
    return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${String(lat)},${String(lng)}`)}&travelmode=driving`;
}

export function canReleaseOrder(status: CourierOrderState["status"]): boolean {
  return ["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"].includes(status);
}

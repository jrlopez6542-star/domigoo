import { URL } from "whatwg-url-without-unicode";

const tokenPattern = /^[A-Za-z0-9_-]{1,128}$/;
const publicPhone = /^\+57\d{10}$/;
const activeLocation = new Set(["PICKED_UP", "AT_DROPOFF"]);
export const customerStatusLabels: Record<string, string> = {
  DRAFT: "Solicitud registrada",
  SEEKING_COURIER: "Buscando domiciliario",
  OFFERED: "Oferta enviada",
  ACCEPTED: "Domiciliario asignado",
  ARRIVING_PICKUP: "En camino al restaurante",
  AT_PICKUP: "En el restaurante",
  PICKED_UP: "Pedido recogido",
  AT_DROPOFF: "En el punto de entrega",
  DELIVERED: "Entregado",
  CANCELLED_RESTAURANT: "Cancelado por el restaurante",
  CANCELLED_COURIER: "Cancelado por el domiciliario",
  CANCELLED_ADMIN: "Cancelado por operaciones",
  EXPIRED: "Expirado",
  FAILED: "No completado",
};
const isStatus = (value: unknown): value is string =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(customerStatusLabels, value);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown, max = 180): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function parsePublicTrackingToken(input: string, publicWeb: string | null): string | null {
  const value = input.trim();
  if (tokenPattern.test(value)) return value;
  if (!publicWeb || value.length > 400 || !/^https?:\/\//i.test(value) || /[\s\\]/u.test(value))
    return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== new URL(publicWeb).origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    const match = /^\/tracking\/([^/]+)\/?$/.exec(url.pathname);
    if (!match?.[1]) return null;
    const token = decodeURIComponent(match[1]);
    return tokenPattern.test(token) ? token : null;
  } catch {
    return null;
  }
}

export type PublicRestaurant = {
  name: string;
  branch: string;
  neighborhood: string | null;
  whatsappUrl: string;
};
export type PublicRestaurantsPage = { items: PublicRestaurant[]; nextOffset: number | null };
export function parsePublicRestaurants(data: unknown): PublicRestaurantsPage {
  const root = record(data);
  if (
    !Array.isArray(root["items"]) ||
    root["items"].length > 50 ||
    typeof root["total"] !== "number" ||
    !Number.isSafeInteger(root["total"]) ||
    root["total"] < 0 ||
    typeof root["offset"] !== "number" ||
    !Number.isSafeInteger(root["offset"]) ||
    root["offset"] < 0 ||
    root["offset"] > 100000 ||
    typeof root["limit"] !== "number" ||
    !Number.isSafeInteger(root["limit"]) ||
    root["limit"] < 1 ||
    root["limit"] > 50
  )
    throw new PublicCustomerError("invalid");
  const next = root["offset"] + root["items"].length;
  return {
    items: root["items"].flatMap((value) => {
      const row = record(value);
      const phone = text(row["whatsapp"], 20);
      const name = text(row["tradeName"]);
      const branch = text(row["branchName"]);
      if (!name || !branch || !publicPhone.test(phone)) return [];
      return [
        {
          name,
          branch,
          neighborhood: text(row["neighborhood"]) || null,
          whatsappUrl: "https://wa.me/" + phone.slice(1),
        },
      ];
    }),
    nextOffset: next > root["offset"] && next < root["total"] && next <= 100000 ? next : null,
  };
}

export const customerMilestones = [
  "Solicitada",
  "Confirmada",
  "En recogida",
  "En camino",
  "Entregada",
] as const;
export function customerMilestoneIndex(status: string): number | null {
  switch (status) {
    case "DRAFT":
    case "SEEKING_COURIER":
    case "OFFERED":
      return 0;
    case "ACCEPTED":
      return 1;
    case "ARRIVING_PICKUP":
    case "AT_PICKUP":
      return 2;
    case "PICKED_UP":
    case "AT_DROPOFF":
      return 3;
    case "DELIVERED":
      return 4;
    default:
      return null;
  }
}
export type CustomerTrackingEvent = { status: string; createdAt: string };
export type CustomerTracking = {
  reference: string;
  restaurant: string;
  status: string;
  firstName: string | null;
  deliveryPin: string | null;
  location: "LIVE" | "STALE" | null;
  events: CustomerTrackingEvent[];
  courierUnavailable: boolean;
};
export function parsePublicCustomerTracking(data: unknown, now = Date.now()): CustomerTracking {
  const root = record(data);
  const reference = text(root["referenceCode"], 80);
  const restaurant = text(root["restaurantName"]);
  if (!reference || !restaurant || !isStatus(root["status"]))
    throw new PublicCustomerError("invalid");
  const active = activeLocation.has(root["status"]);
  const unavailable = root["cancelReasonCode"] === "COURIER_UNAVAILABLE";
  const pin = typeof root["deliveryPin"] === "string" ? root["deliveryPin"] : "";
  const point = record(root["courierLocation"]);
  const pointTime = typeof point["recordedAt"] === "string" ? Date.parse(point["recordedAt"]) : NaN;
  const age = now - pointTime;
  const validPoint =
    active &&
    !unavailable &&
    age >= 0 &&
    age <= 900000 &&
    typeof point["latitude"] === "number" &&
    Number.isFinite(point["latitude"]) &&
    Math.abs(point["latitude"]) <= 90 &&
    typeof point["longitude"] === "number" &&
    Number.isFinite(point["longitude"]) &&
    Math.abs(point["longitude"]) <= 180 &&
    (root["locationState"] === "LIVE" || root["locationState"] === "STALE") &&
    point["state"] === root["locationState"];
  const rawEvents = Array.isArray(root["events"]) ? root["events"].slice(-100) : [];
  return {
    reference,
    restaurant,
    status: root["status"],
    firstName: unavailable
      ? null
      : (text(root["courierFirstName"], 55).split(/\s+/u)[0] ?? "") || null,
    deliveryPin: !unavailable && active && /^\d{4,12}$/.test(pin) ? pin : null,
    location: validPoint
      ? age <= 120000 && root["locationState"] === "LIVE"
        ? "LIVE"
        : "STALE"
      : null,
    courierUnavailable: unavailable,
    events: rawEvents
      .flatMap((value) => {
        const row = record(value);
        if (
          !isStatus(row["toStatus"]) ||
          typeof row["createdAt"] !== "string" ||
          row["createdAt"].length > 40
        )
          return [];
        const created = Date.parse(row["createdAt"]);
        return Number.isFinite(created)
          ? [{ status: row["toStatus"], createdAt: new Date(created).toISOString() }]
          : [];
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

export class PublicCustomerError extends Error {
  constructor(readonly code: "offline" | "not-found" | "invalid" | "unavailable") {
    super("No se pudo completar la consulta.");
  }
}

export function makePublicCustomerApi(origin: string, send: typeof fetch = fetch) {
  const base = origin.replace(/\/+$/u, "");
  const parsed = new URL(base);
  if (
    (parsed.protocol !== "https:" && base !== "http://127.0.0.1:18101") ||
    parsed.origin !== base ||
    parsed.username ||
    parsed.password
  ) {
    throw new PublicCustomerError("invalid");
  }
  async function read(path: string, outerSignal?: AbortSignal): Promise<unknown> {
    const controller = new AbortController();
    const relay = () => {
      controller.abort();
    };
    if (outerSignal?.aborted) relay();
    else outerSignal?.addEventListener("abort", relay, { once: true });
    const timeout = setTimeout(relay, 12000);
    try {
      const res = await send(base + path, {
        method: "GET",
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      if (res.status === 404) throw new PublicCustomerError("not-found");
      if (!res.ok) throw new PublicCustomerError("unavailable");
      return await res.json();
    } catch (error) {
      throw error instanceof PublicCustomerError ? error : new PublicCustomerError("offline");
    } finally {
      clearTimeout(timeout);
      outerSignal?.removeEventListener("abort", relay);
    }
  }
  return {
    async list(query: string, offset = 0, signal?: AbortSignal) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
        throw new PublicCustomerError("invalid");
      const page = await read(
        "/v1/public/restaurants?limit=20&offset=" +
          String(offset) +
          "&q=" +
          encodeURIComponent(query.trim().slice(0, 120)),
        signal,
      );
      return parsePublicRestaurants(page);
    },
    async track(token: string, signal?: AbortSignal) {
      if (!tokenPattern.test(token)) throw new PublicCustomerError("invalid");
      return parsePublicCustomerTracking(
        await read("/v1/tracking/" + encodeURIComponent(token), signal),
      );
    },
  };
}

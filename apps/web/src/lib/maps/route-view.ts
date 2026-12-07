import type { MapPoint } from "./tocancipa";

/** Estados en los que la API calcula la ruta hacia la siguiente parada. */
export const ROUTE_ACTIVE_STATUSES = new Set([
  "ACCEPTED",
  "ARRIVING_PICKUP",
  "AT_PICKUP",
  "PICKED_UP",
  "AT_DROPOFF",
]);
export const PUBLIC_ETA_STATUSES = new Set(["PICKED_UP", "AT_DROPOFF"]);
export const ROUTE_UNAVAILABLE_TEXT = "Ruta no disponible";

export type RouteLeg = "PICKUP" | "DROPOFF";
export type CourierRoute =
  | {
      state: "AVAILABLE";
      leg: RouteLeg;
      etaMinutes: number;
      distanceMeters: number;
      path: MapPoint[];
    }
  | { state: "UNAVAILABLE"; leg: RouteLeg | null };
export type RestaurantEta =
  | { state: "AVAILABLE"; leg: RouteLeg; etaMinutes: number }
  | { state: "UNAVAILABLE"; leg: RouteLeg | null };
/** Ruta pública hasta la puerta (decisión del dueño 07/12/2026), coordenadas a 4 decimales. */
export type PublicRoute = { path: MapPoint[]; destination: MapPoint };
export type PublicEta =
  | { state: "AVAILABLE"; minutes: number; route: PublicRoute | null }
  | { state: "UNAVAILABLE" | "NOT_STARTED" };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const leg = (value: unknown): RouteLeg | null =>
  value === "PICKUP" || value === "DROPOFF" ? value : null;
const minutes = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 600 ? value : null;

/** Respuesta del domiciliario. Si algo no cuadra se trata como "Ruta no disponible". */
export function readCourierRoute(payload: unknown): CourierRoute {
  const body = record(payload);
  const routeLeg = leg(body?.["leg"]);
  const eta = minutes(body?.["etaMinutes"]);
  const distance = body?.["distanceMeters"];
  const geometry = body?.["geometry"];
  if (
    body?.["state"] !== "AVAILABLE" ||
    routeLeg === null ||
    eta === null ||
    typeof distance !== "number" ||
    !Number.isFinite(distance) ||
    distance < 0 ||
    !Array.isArray(geometry) ||
    geometry.length < 2
  ) {
    return { state: "UNAVAILABLE", leg: routeLeg };
  }
  const path: MapPoint[] = [];
  for (const pair of geometry) {
    if (
      !Array.isArray(pair) ||
      typeof pair[0] !== "number" ||
      typeof pair[1] !== "number" ||
      !Number.isFinite(pair[0]) ||
      !Number.isFinite(pair[1])
    ) {
      return { state: "UNAVAILABLE", leg: routeLeg };
    }
    path.push({ lng: pair[0], lat: pair[1] });
  }
  return { state: "AVAILABLE", leg: routeLeg, etaMinutes: eta, distanceMeters: distance, path };
}

export function readRestaurantEta(payload: unknown): RestaurantEta {
  const body = record(payload);
  const routeLeg = leg(body?.["leg"]);
  const eta = minutes(body?.["etaMinutes"]);
  return body?.["state"] === "AVAILABLE" && routeLeg !== null && eta !== null
    ? { state: "AVAILABLE", leg: routeLeg, etaMinutes: eta }
    : { state: "UNAVAILABLE", leg: routeLeg };
}

export function readPublicEta(payload: unknown): PublicEta {
  const body = record(payload);
  if (body?.["state"] === "NOT_STARTED") return { state: "NOT_STARTED" };
  const value = minutes(body?.["etaMinutesApprox"]);
  return body?.["state"] === "AVAILABLE" && value !== null
    ? { state: "AVAILABLE", minutes: value, route: readPublicRoute(body["route"]) }
    : { state: "UNAVAILABLE" };
}

function readPoint(value: unknown): MapPoint | null {
  return Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
    ? { lng: value[0], lat: value[1] }
    : null;
}

/** Ruta pública; cualquier dato inválido devuelve null y la página sigue sin trazado. */
export function readPublicRoute(payload: unknown): PublicRoute | null {
  const body = record(payload);
  const geometry = body?.["geometry"];
  const destination = readPoint(body?.["destination"]);
  if (!Array.isArray(geometry) || geometry.length < 2 || destination === null) return null;
  const path: MapPoint[] = [];
  for (const pair of geometry) {
    const point = readPoint(pair);
    if (point === null) return null;
    path.push(point);
  }
  return { path, destination };
}

export function formatDistance(meters: number): string {
  return meters < 1000
    ? `${String(Math.max(10, Math.round(meters / 10) * 10))} m`
    : `${(meters / 1000).toLocaleString("es-CO", { maximumFractionDigits: 1 })} km`;
}

export function courierRouteText(route: CourierRoute): string {
  if (route.state !== "AVAILABLE") return ROUTE_UNAVAILABLE_TEXT;
  const target = route.leg === "PICKUP" ? "al restaurante" : "a la entrega";
  return `Llegada estimada ${target}: ${String(route.etaMinutes)} min · ${formatDistance(route.distanceMeters)} por calles`;
}

export function restaurantEtaText(eta: RestaurantEta): string {
  if (eta.state !== "AVAILABLE") return ROUTE_UNAVAILABLE_TEXT;
  return eta.leg === "PICKUP"
    ? `El domiciliario llega al restaurante en unos ${String(eta.etaMinutes)} min`
    : `Entrega estimada en unos ${String(eta.etaMinutes)} min`;
}

export function publicEtaText(eta: PublicEta): string | null {
  if (eta.state === "NOT_STARTED") return null;
  return eta.state === "AVAILABLE"
    ? `Llegada aproximada: ${String(eta.minutes)} min o menos`
    : ROUTE_UNAVAILABLE_TEXT;
}

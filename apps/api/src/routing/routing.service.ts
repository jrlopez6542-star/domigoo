import { Injectable } from "@nestjs/common";
import { OsrmClient, type LngLat, type RoutingProfile, type StreetRoute } from "./osrm.client.js";
import type { RouteContext } from "./routing.repository.js";

const PICKUP_LEG = new Set(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"]);
const DROPOFF_LEG = new Set(["PICKED_UP", "AT_DROPOFF"]);

export type RouteLeg = "PICKUP" | "DROPOFF";
export type RouteUnavailableReason = "NOT_ACTIVE" | "NO_LOCATION" | "NO_ROUTE" | "ROUTING_DISABLED";

/** Vista del domiciliario: ruta completa por calles hacia su siguiente parada. */
export type CourierRouteView =
  | {
      state: "AVAILABLE";
      leg: RouteLeg;
      distanceMeters: number;
      durationSeconds: number;
      etaMinutes: number;
      geometry: readonly LngLat[];
    }
  | { state: "UNAVAILABLE"; leg: RouteLeg | null; reason: RouteUnavailableReason };

/** Vista del restaurante: solo tiempo estimado; sin geometría ni posición del domiciliario. */
export type EtaView =
  | { state: "AVAILABLE"; leg: RouteLeg; etaMinutes: number }
  | { state: "UNAVAILABLE"; leg: RouteLeg | null; reason: RouteUnavailableReason };

/**
 * Vista pública: tiempo aproximado en bloques de 5 minutos y, por decisión del dueño
 * (07/12/2026), la ruta por calles hasta la puerta, solo camino a la entrega (PICKED_UP /
 * AT_DROPOFF). Todas las coordenadas van redondeadas a 4 decimales (~11 m). Fuera de ese tramo
 * (DELIVERED, CANCELLED…) no hay ruta, y un enlace vencido o revocado responde 404.
 */
export type PublicRoute = { geometry: readonly LngLat[]; destination: LngLat };
export type PublicEtaView =
  | { state: "AVAILABLE"; etaMinutesApprox: number; route: PublicRoute }
  | { state: "UNAVAILABLE" | "NOT_STARTED" };

export const PUBLIC_COORDINATE_DECIMALS = 4;
const roundCoordinate = (value: number) => Math.round(value * 1e4) / 1e4;
export const roundPoint = (point: LngLat): LngLat => [
  roundCoordinate(point[0]),
  roundCoordinate(point[1]),
];

/** Redondea a 4 decimales y quita puntos consecutivos repetidos tras el redondeo. */
export function publicGeometry(geometry: readonly LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const point of geometry) {
    const rounded = roundPoint(point);
    const last = out.at(-1);
    if (last === undefined || last[0] !== rounded[0] || last[1] !== rounded[1]) out.push(rounded);
  }
  return out;
}

export function profileForVehicle(vehicleType: string | null): RoutingProfile {
  return vehicleType === "BICYCLE" || vehicleType === "ELECTRIC" ? "bicycle" : "car";
}

export function legForStatus(status: string): RouteLeg | null {
  if (PICKUP_LEG.has(status)) return "PICKUP";
  if (DROPOFF_LEG.has(status)) return "DROPOFF";
  return null;
}

export const etaMinutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));
export const approxMinutes = (seconds: number) => Math.max(5, Math.ceil(seconds / 300) * 5);

@Injectable()
export class RoutingService {
  constructor(private readonly osrm: OsrmClient) {}

  private async compute(
    context: RouteContext,
  ): Promise<
    | { ok: true; leg: RouteLeg; route: StreetRoute }
    | { ok: false; leg: RouteLeg | null; reason: RouteUnavailableReason }
  > {
    const leg = legForStatus(context.status);
    if (leg === null) return { ok: false, leg, reason: "NOT_ACTIVE" };
    if (!this.osrm.enabled) return { ok: false, leg, reason: "ROUTING_DISABLED" };
    const target = leg === "PICKUP" ? context.pickup : context.dropoff;
    if (context.courier === null || target === null) {
      return { ok: false, leg, reason: "NO_LOCATION" };
    }
    const route = await this.osrm.route(
      profileForVehicle(context.vehicleType),
      context.courier,
      target,
    );
    return route === null ? { ok: false, leg, reason: "NO_ROUTE" } : { ok: true, leg, route };
  }

  async forCourier(context: RouteContext): Promise<CourierRouteView> {
    const result = await this.compute(context);
    if (!result.ok) return { state: "UNAVAILABLE", leg: result.leg, reason: result.reason };
    const { leg, route } = result;
    return {
      state: "AVAILABLE",
      leg,
      distanceMeters: route.distanceMeters,
      durationSeconds: route.durationSeconds,
      etaMinutes: etaMinutes(route.durationSeconds),
      geometry: route.geometry,
    };
  }

  async forRestaurant(context: RouteContext): Promise<EtaView> {
    const result = await this.compute(context);
    if (!result.ok) return { state: "UNAVAILABLE", leg: result.leg, reason: result.reason };
    return {
      state: "AVAILABLE",
      leg: result.leg,
      etaMinutes: etaMinutes(result.route.durationSeconds),
    };
  }

  async forPublic(context: RouteContext): Promise<PublicEtaView> {
    if (legForStatus(context.status) !== "DROPOFF") return { state: "NOT_STARTED" };
    const result = await this.compute(context);
    if (!result.ok || context.dropoff === null) return { state: "UNAVAILABLE" };
    const geometry = publicGeometry(result.route.geometry);
    if (geometry.length < 2) return { state: "UNAVAILABLE" };
    return {
      state: "AVAILABLE",
      etaMinutesApprox: approxMinutes(result.route.durationSeconds),
      route: { geometry, destination: roundPoint(context.dropoff) },
    };
  }
}

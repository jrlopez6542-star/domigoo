import { Injectable } from "@nestjs/common";
import { Database } from "../database.js";
import { hashTrackingToken } from "../tracking/tracking.repository.js";

export type RouteContext = {
  status: string;
  viewer: "COURIER" | "RESTAURANT" | null;
  vehicleType: string | null;
  pickup: readonly [number, number] | null;
  dropoff: readonly [number, number] | null;
  /** Último ping ACTIVE_SERVICE de ≤ 15 min posterior al consentimiento de geolocalización vigente. */
  courier: readonly [number, number] | null;
};

type Row = {
  status: string;
  isCourier: boolean;
  isRestaurant: boolean;
  vehicleType: string | null;
  pickupLongitude: number | null;
  pickupLatitude: number | null;
  dropoffLongitude: number | null;
  dropoffLatitude: number | null;
  courierLongitude: number | null;
  courierLatitude: number | null;
};

const point = (lon: number | null, lat: number | null): readonly [number, number] | null =>
  typeof lon === "number" && typeof lat === "number" && Number.isFinite(lon) && Number.isFinite(lat)
    ? [lon, lat]
    : null;

// Misma regla de frescura y consentimiento que el seguimiento público (ORDEN 068).
const SELECT_CONTEXT = `
  SELECT o.status::text AS status,
         COALESCE(c."userId" = $2::uuid, false) AS "isCourier",
         EXISTS (
           SELECT 1 FROM restaurant_memberships m
           WHERE m."restaurantId" = o."restaurantId" AND m."userId" = $2::uuid AND m.status = 'ACTIVE'
             AND m.role IN ('OWNER', 'MANAGER', 'OPERATOR')
         ) AS "isRestaurant",
         veh.type AS "vehicleType",
         ST_X(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLongitude",
         ST_Y(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLatitude",
         ST_X(o."dropoffLocation"::geometry)::float8 AS "dropoffLongitude",
         ST_Y(o."dropoffLocation"::geometry)::float8 AS "dropoffLatitude",
         ST_X(ping.location::geometry)::float8 AS "courierLongitude",
         ST_Y(ping.location::geometry)::float8 AS "courierLatitude"
  FROM orders o
  LEFT JOIN branches b ON b.id = o."branchId"
  LEFT JOIN couriers c ON c.id = o."assignedCourierId"
  LEFT JOIN LATERAL (
    SELECT v.type::text AS type FROM vehicles v WHERE v."courierId" = c.id AND v.status = 'ACTIVE' LIMIT 1
  ) veh ON true
  LEFT JOIN LATERAL (
    SELECT lp.location FROM location_pings lp
    WHERE o.status IN ('ACCEPTED', 'ARRIVING_PICKUP', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF')
      AND lp."orderId" = o.id AND lp."courierId" = c.id AND lp.purpose = 'ACTIVE_SERVICE'
      AND lp."recordedAt" >= now() - interval '15 minutes'
      AND lp."recordedAt" >= (
        SELECT gr."grantedAt" FROM consent_records gr
        WHERE gr."userId" = c."userId" AND gr.purpose = 'GEOLOCATION' AND gr."revokedAt" IS NULL
        ORDER BY gr."grantedAt" DESC LIMIT 1
      )
    ORDER BY lp."recordedAt" DESC, lp.id DESC LIMIT 1
  ) ping ON true`;

function toContext(row: Row | undefined): RouteContext | null {
  if (row === undefined) return null;
  return {
    status: row.status,
    viewer: row.isCourier ? "COURIER" : row.isRestaurant ? "RESTAURANT" : null,
    vehicleType: row.vehicleType,
    pickup: point(row.pickupLongitude, row.pickupLatitude),
    dropoff: point(row.dropoffLongitude, row.dropoffLatitude),
    courier: point(row.courierLongitude, row.courierLatitude),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class RoutingRepository {
  constructor(private readonly database: Database) {}

  async forViewer(orderId: string, userId: string): Promise<RouteContext | null> {
    if (!UUID.test(orderId) || !UUID.test(userId)) return null;
    const result = await this.database.pool.query<Row>(`${SELECT_CONTEXT} WHERE o.id = $1::uuid`, [
      orderId,
      userId,
    ]);
    const context = toContext(result.rows[0]);
    return context?.viewer ? context : null;
  }

  /** Contexto para el enlace público vigente; sin rol de visor. */
  async forPublicToken(rawToken: string): Promise<RouteContext | null> {
    if (rawToken.length < 16 || rawToken.length > 128 || !/^[A-Za-z0-9_-]+$/.test(rawToken)) {
      return null;
    }
    const result = await this.database.pool.query<Row>(
      `${SELECT_CONTEXT}
       JOIN tracking_links l ON l."orderId" = o.id
       WHERE l."tokenHash" = $1 AND l."revokedAt" IS NULL AND l."expiresAt" > now()
       LIMIT 1`,
      [hashTrackingToken(rawToken), "00000000-0000-0000-0000-000000000000"],
    );
    return toContext(result.rows[0]);
  }
}

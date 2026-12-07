import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { Database } from "../database.js";
import {
  restaurantCourierView,
  type RestaurantCourierView,
} from "../couriers/restaurant-courier-view.js";
import { DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS } from "../orders/wave-search.js";
import { CANDIDATE_SQL, RESTAURANT_CANDIDATES_SQL } from "./candidate-query.js";

export type RestaurantCourierCandidate = RestaurantCourierView & {
  courierId: string;
  distanceBucketMeters: number;
};

export type PingInput = {
  userId: string;
  longitude: number;
  latitude: number;
  accuracyM: number | null;
};

@Injectable()
export class GeoRepository {
  constructor(private readonly database: Database) {}

  async setAvailability(
    userId: string,
    state: "AVAILABLE" | "OFFLINE",
  ): Promise<"ok" | "missing" | "not-approved" | "needs-consent"> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      // Mismo orden de bloqueo que setCourierSuspension: couriers FOR UPDATE -> courier_availabilities
      const courierRow = await client.query<{ id: string; status: string }>(
        `SELECT id, status::text AS status FROM couriers WHERE "userId" = $1 FOR UPDATE`,
        [userId],
      );
      const courier = courierRow.rows[0];
      if (courier === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }
      if (state === "OFFLINE") {
        await client.query(
          `INSERT INTO courier_availabilities ("courierId", state, "updatedAt")
           VALUES ($1, 'OFFLINE', now())
           ON CONFLICT ("courierId") DO UPDATE SET state = 'OFFLINE', "updatedAt" = now()`,
          [courier.id],
        );
        await client.query("COMMIT");
        return "ok";
      }
      if (courier.status !== "APPROVED") {
        await client.query("ROLLBACK");
        return "not-approved";
      }
      const consentRow = await client.query<{ id: string }>(
        `SELECT id FROM consent_records
         WHERE "userId" = $1 AND purpose = 'GEOLOCATION' AND "revokedAt" IS NULL
         ORDER BY "grantedAt" DESC
         LIMIT 1`,
        [userId],
      );
      const consentId = consentRow.rows[0]?.id ?? null;
      if (consentId === null) {
        await client.query("ROLLBACK");
        return "needs-consent";
      }
      await client.query(
        `INSERT INTO courier_availabilities ("courierId", state, "consentId", "updatedAt")
         VALUES ($1, 'AVAILABLE', $2, now())
         ON CONFLICT ("courierId") DO UPDATE
           SET state = 'AVAILABLE', "consentId" = EXCLUDED."consentId", "updatedAt" = now()`,
        [courier.id, consentId],
      );
      await client.query("COMMIT");
      return "ok";
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async recordPing(input: PingInput): Promise<"ok" | "missing" | "needs-consent" | "unavailable"> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const courierResult = await client.query<{ id: string }>(
        `SELECT id FROM couriers WHERE "userId" = $1`,
        [input.userId],
      );
      const courierId = courierResult.rows[0]?.id;
      if (courierId === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }
      // La revocación toma primero el consentimiento y después el domiciliario.
      const consent = await client.query<{ id: string }>(
        `SELECT id FROM consent_records
         WHERE "userId" = $1 AND purpose = 'GEOLOCATION' AND "revokedAt" IS NULL
         ORDER BY "grantedAt" DESC
         LIMIT 1 FOR SHARE`,
        [input.userId],
      );
      const consentId = consent.rows[0]?.id;
      if (consentId === undefined) {
        await client.query("ROLLBACK");
        return "needs-consent";
      }
      // Serializa pings del mismo domiciliario para que el límite de 10 s no tenga carreras.
      await client.query(`SELECT id FROM couriers WHERE id = $1 FOR UPDATE`, [courierId]);
      const orderResult = await client.query<{ id: string }>(
        `SELECT id FROM orders
         WHERE "assignedCourierId" = $1
           AND status IN ('ACCEPTED', 'ARRIVING_PICKUP', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF')
         ORDER BY "updatedAt" DESC, id DESC LIMIT 1`,
        [courierId],
      );
      const orderId = orderResult.rows[0]?.id ?? null;
      const updated = await client.query(
        `UPDATE courier_availabilities
         SET location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
             "recordedAt" = now(), "accuracyM" = $4, "consentId" = $5, "updatedAt" = now()
         WHERE "courierId" = $1 AND state = 'AVAILABLE'`,
        [courierId, input.longitude, input.latitude, input.accuracyM, consentId],
      );
      if ((updated.rowCount ?? 0) === 0 && orderId === null) {
        await client.query("ROLLBACK");
        return "unavailable";
      }
      await client.query(
        `INSERT INTO location_pings (id, "courierId", "orderId", purpose, location, "accuracyM", "recordedAt")
         SELECT gen_random_uuid(), $1, $5::uuid,
           CASE WHEN $5::uuid IS NULL THEN 'AVAILABILITY'::"LocationPurpose" ELSE 'ACTIVE_SERVICE'::"LocationPurpose" END,
           ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, now()
         WHERE $5::uuid IS NULL OR NOT EXISTS (
           SELECT 1 FROM location_pings
           WHERE "orderId" = $5::uuid AND "courierId" = $1 AND purpose = 'ACTIVE_SERVICE'
             AND "recordedAt" > now() - interval '10 seconds'
         )`,
        [courierId, input.longitude, input.latitude, input.accuracyM, orderId],
      );
      await client.query("COMMIT");
      return "ok";
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async candidates(
    branchId: string,
    userId: string,
    radiusMeters: number | undefined,
  ): Promise<RestaurantCourierCandidate[] | "hidden"> {
    const member = await this.database.pool.query(
      `SELECT 1
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurant_memberships m ON m."restaurantId" = e."restaurantId"
       WHERE b.id = $1 AND m."userId" = $2 AND m.status = 'ACTIVE'`,
      [branchId, userId],
    );
    if ((member.rowCount ?? 0) === 0) {
      return "hidden";
    }
    const policy = await this.database.pool.query<{
      radius: number;
      freshness: number;
      nonMotorRadius: number;
    }>(
      `SELECT "offerRadiusMeters" AS radius, "locationFreshnessSeconds" AS freshness,
              "nonMotorOfferRadiusMeters" AS "nonMotorRadius"
       FROM operations_policies WHERE status = 'PUBLISHED' LIMIT 1`,
    );
    const config = policy.rows[0];
    if (config === undefined && radiusMeters === undefined) return [];
    const result = await this.database.pool.query<{
      id: string;
      firstName: string;
      lastName: string;
      vehicleType: string;
      distanceBucketMeters: number;
    }>(RESTAURANT_CANDIDATES_SQL, [
      branchId,
      config?.freshness ?? 120,
      radiusMeters ?? config?.radius,
      config?.nonMotorRadius ?? DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS,
    ]);
    return result.rows.flatMap((row) => {
      const profile = restaurantCourierView(row.firstName, row.lastName, row.vehicleType);
      return profile === null
        ? []
        : [{ courierId: row.id, ...profile, distanceBucketMeters: row.distanceBucketMeters }];
    });
  }

  async isEligible(
    branchId: string,
    courierId: string,
    radiusMeters: number,
    db: Pick<PoolClient, "query"> = this.database.pool,
    nonMotorOfferRadiusMeters?: number,
  ): Promise<boolean> {
    const ids = await this.idsInRadius(branchId, radiusMeters, db, {
      ...(nonMotorOfferRadiusMeters !== undefined ? { nonMotorOfferRadiusMeters } : {}),
    });
    return ids.includes(courierId);
  }

  async listEligible(
    branchId: string,
    radiusMeters: number,
    limit: number,
    db: Pick<PoolClient, "query"> = this.database.pool,
    nonMotorOfferRadiusMeters?: number,
  ): Promise<string[]> {
    const ids = await this.idsInRadius(branchId, radiusMeters, db, {
      ...(nonMotorOfferRadiusMeters !== undefined ? { nonMotorOfferRadiusMeters } : {}),
    });
    return ids.slice(0, limit);
  }

  async listEligibleForPolicy(
    branchId: string,
    radiusMeters: number,
    limit: number,
    options: {
      freshnessSeconds?: number;
      nonMotorOfferRadiusMeters?: number;
      excludeCourierIds?: readonly string[];
    } = {},
    db: Pick<PoolClient, "query"> = this.database.pool,
  ): Promise<string[]> {
    if (limit <= 0) {
      return [];
    }
    const ids = await this.idsInRadius(branchId, radiusMeters, db, {
      ...(options.freshnessSeconds !== undefined
        ? { freshnessSeconds: options.freshnessSeconds }
        : {}),
      ...(options.nonMotorOfferRadiusMeters !== undefined
        ? { nonMotorOfferRadiusMeters: options.nonMotorOfferRadiusMeters }
        : {}),
    });
    const excluded =
      options.excludeCourierIds !== undefined && options.excludeCourierIds.length > 0
        ? new Set(options.excludeCourierIds)
        : null;
    const filtered = excluded === null ? ids : ids.filter((id) => !excluded.has(id));
    return filtered.slice(0, limit);
  }

  private async idsInRadius(
    branchId: string,
    radiusMeters: number,
    db: Pick<PoolClient, "query"> = this.database.pool,
    options: {
      freshnessSeconds?: number;
      nonMotorOfferRadiusMeters?: number;
    } = {},
  ): Promise<string[]> {
    let freshness = options.freshnessSeconds;
    let nonMotorRadius = options.nonMotorOfferRadiusMeters;
    if (freshness === undefined || nonMotorRadius === undefined) {
      const policy = await db.query<{
        seconds: number;
        nonMotorRadius?: number | null;
      }>(
        `SELECT "locationFreshnessSeconds" AS seconds,
                "nonMotorOfferRadiusMeters" AS "nonMotorRadius"
         FROM operations_policies WHERE status = 'PUBLISHED' LIMIT 1`,
      );
      freshness = freshness ?? policy.rows[0]?.seconds ?? 120;
      nonMotorRadius =
        nonMotorRadius ?? policy.rows[0]?.nonMotorRadius ?? DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS;
    }
    const result = await db.query<{ id: string }>(CANDIDATE_SQL, [
      branchId,
      freshness,
      radiusMeters,
      nonMotorRadius,
    ]);
    return result.rows.map((row) => row.id);
  }
}

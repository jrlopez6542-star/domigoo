import { Injectable, Optional } from "@nestjs/common";
import { Database } from "../database.js";
import { ExpirationRepository } from "../orders/expiration.repository.js";
import { currentEnforcedDays } from "../retention/retention-matrix.js";

export type MaintenanceSummary = {
  expiredOrders: number;
  expiredOffers: number;
  expiredCourierInvitations: number;
  purgedAccessInvites: number;
  revokedExpiredTrackingLinks: number;
  purgedSessions: number;
  purgedIdempotencyKeys: number;
  purgedRateLimitBuckets: number;
  purgedLocationPings: number;
  purgedTrackingAccesses: number;
};

@Injectable()
export class MaintenanceService {
  constructor(
    private readonly database: Database,
    @Optional() private readonly expiration?: ExpirationRepository,
  ) {}

  async runMaintenance(now = new Date()): Promise<MaintenanceSummary> {
    const staleResult = this.expiration
      ? await this.expiration.expireStale(now)
      : { expiredOrders: 0, expiredOffers: 0 };

    if (this.expiration && typeof this.expiration.advanceWaves === "function") {
      await this.expiration.advanceWaves(now);
    }

    const remainingExpiredOffers = await this.execCount(
      `UPDATE dispatch_offers
       SET status = 'EXPIRED'
       WHERE status = 'PENDING' AND "expiresAt" < $1`,
      [now],
    );
    const expiredOffers = staleResult.expiredOffers + remainingExpiredOffers;

    const expiredCourierInvitations = await this.execCount(
      `UPDATE courier_invitations
       SET status = 'EXPIRED'
       WHERE status = 'PENDING' AND "expiresAt" < $1`,
      [now],
    );

    const purgedAccessInvites = await this.execCount(
      `DELETE FROM access_invites
       WHERE "consumedAt" IS NULL AND "expiresAt" < $1`,
      [now],
    );

    const revokedExpiredTrackingLinks = await this.execCount(
      `UPDATE tracking_links
       SET "revokedAt" = $1
       WHERE "revokedAt" IS NULL AND "expiresAt" < $1`,
      [now],
    );

    const purgedSessions = await this.execCount(
      `DELETE FROM sessions
       WHERE "expiresAt" < $1`,
      [now],
    );

    const purgedIdempotencyKeys = await this.execCount(
      `DELETE FROM idempotency_keys
       WHERE "expiresAt" < $1`,
      [now],
    );

    const purgedRateLimitBuckets = await this.execCount(
      `DELETE FROM rate_limit_buckets
       WHERE "windowStart" < ($1::timestamptz - interval '24 hours')
         AND ("blockedUntil" IS NULL OR "blockedUntil" < $1::timestamptz)`,
      [now],
    );

    // Retención vigente (ORDEN 052, decisión del propietario t289): el plazo sale de
    // `currentEnforcedDays` en la matriz de retención (30 días para location_pings y 90 días
    // para tracking_accesses), conservando los pings ligados a incidentes abiertos.
    const purgedLocationPings = await this.execCount(
      `DELETE FROM location_pings
       WHERE "recordedAt" < ($1::timestamptz - ($2::int * interval '1 day'))
         AND (
           "orderId" IS NULL
           OR NOT EXISTS (
             SELECT 1 FROM incidents i
             WHERE i."orderId" = location_pings."orderId"
               AND i.status NOT IN ('RESOLVED', 'DISMISSED')
           )
         )`,
      [now, currentEnforcedDays("location_pings")],
    );

    const purgedTrackingAccesses = await this.execCount(
      `DELETE FROM tracking_accesses
       WHERE "accessedAt" < ($1::timestamptz - ($2::int * interval '1 day'))`,
      [now, currentEnforcedDays("tracking_accesses")],
    );

    return {
      expiredOrders: staleResult.expiredOrders,
      expiredOffers,
      expiredCourierInvitations,
      purgedAccessInvites,
      revokedExpiredTrackingLinks,
      purgedSessions,
      purgedIdempotencyKeys,
      purgedRateLimitBuckets,
      purgedLocationPings,
      purgedTrackingAccesses,
    };
  }

  private async execCount(sql: string, params: unknown[]): Promise<number> {
    const result = await this.database.pool.query(sql, params);
    return result.rowCount ?? 0;
  }
}

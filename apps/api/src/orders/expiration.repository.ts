import { Injectable, Optional } from "@nestjs/common";
import { Database } from "../database.js";
import { CANDIDATE_SQL } from "../geo/candidate-query.js";
import { GeoRepository } from "../geo/geo.repository.js";
import {
  computeNextWaveAt,
  computeWaveRadius,
  DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS,
} from "./wave-search.js";

export type AdvanceWavesResult = {
  advancedOrders: number;
  createdOffers: number;
};

@Injectable()
export class ExpirationRepository {
  constructor(
    private readonly database: Database,
    @Optional() private readonly geo?: GeoRepository,
  ) {}

  async expireStale(at: Date): Promise<{ expiredOrders: number; expiredOffers: number }> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const staleOrders = await client.query<{ id: string }>(
        `SELECT id
         FROM orders
         WHERE status = 'SEEKING_COURIER'
           AND "seekingExpiresAt" IS NOT NULL
           AND "seekingExpiresAt" <= $1
         FOR UPDATE SKIP LOCKED`,
        [at],
      );

      let expiredOrders = 0;
      let expiredOffers = 0;

      for (const row of staleOrders.rows) {
        const updated = await client.query(
          `UPDATE orders
           SET status = 'EXPIRED',
               "nextWaveAt" = NULL,
               "pickupPinCiphertext" = NULL,
               "deliveryPinCiphertext" = NULL,
               "updatedAt" = now()
           WHERE id = $1 AND status = 'SEEKING_COURIER'`,
          [row.id],
        );
        if (updated.rowCount === 1) {
          expiredOrders += 1;
          await client.query(
            `INSERT INTO order_events (
               id, "orderId", "fromStatus", "toStatus", "actorKind", "actorId", reason, "createdAt"
             ) VALUES (
               gen_random_uuid(), $1, 'SEEKING_COURIER', 'EXPIRED', 'SYSTEM', NULL, 'seeking_expired', now()
             )`,
            [row.id],
          );
          const offersForOrder = await client.query(
            `UPDATE dispatch_offers
             SET status = 'EXPIRED', "respondedAt" = now()
             WHERE "orderId" = $1 AND status = 'PENDING'`,
            [row.id],
          );
          expiredOffers += offersForOrder.rowCount ?? 0;
        }
      }

      const staleOffers = await client.query(
        `UPDATE dispatch_offers
         SET status = 'EXPIRED', "respondedAt" = now()
         WHERE status = 'PENDING' AND "expiresAt" <= $1`,
        [at],
      );
      expiredOffers += staleOffers.rowCount ?? 0;

      await client.query("COMMIT");
      return { expiredOrders, expiredOffers };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * ORDEN 058: avanza de forma idempotente las oleadas de pedidos abiertos en `SEEKING_COURIER`
   * cuya `nextWaveAt <= at` y aún no vencen (`seekingExpiresAt > at`).
   * Usa `FOR UPDATE OF o SKIP LOCKED` para evitar duplicados bajo ejecución concurrente.
   */
  async advanceWaves(at: Date): Promise<AdvanceWavesResult> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const dueOrders = await client.query<{
        id: string;
        branchId: string;
        searchWave: number;
        seekingExpiresAt: Date | string;
        offerRadiusMeters: number;
        radiusGrowthMeters: number;
        maxRadiusMeters: number;
        nonMotorOfferRadiusMeters?: number | null;
        waveIntervalSeconds: number;
        openOfferTtlSeconds: number;
        maxOffersPerWave: number;
        locationFreshnessSeconds: number;
      }>(
        `SELECT o.id,
                o."branchId",
                o."searchWave",
                o."seekingExpiresAt",
                p."offerRadiusMeters",
                p."radiusGrowthMeters",
                p."maxRadiusMeters",
                p."nonMotorOfferRadiusMeters",
                p."waveIntervalSeconds",
                p."openOfferTtlSeconds",
                p."maxOffersPerWave",
                p."locationFreshnessSeconds"
         FROM orders o
         JOIN operations_policies p ON p.id = o."operationsPolicyId"
         WHERE o.status = 'SEEKING_COURIER'
           AND o."dispatchMode" = 'OPEN'
           AND o."nextWaveAt" IS NOT NULL
           AND o."nextWaveAt" <= $1
           AND o."seekingExpiresAt" IS NOT NULL
           AND o."seekingExpiresAt" > $1
         ORDER BY o."nextWaveAt" ASC, o.id ASC
         FOR UPDATE OF o SKIP LOCKED`,
        [at],
      );

      let advancedOrders = 0;
      let createdOffers = 0;

      for (const order of dueOrders.rows) {
        // 1. Vencer ofertas PENDING ya expiradas de este pedido antes de evaluar exclusiones.
        await client.query(
          `UPDATE dispatch_offers
           SET status = 'EXPIRED', "respondedAt" = $2
           WHERE "orderId" = $1 AND status = 'PENDING' AND "expiresAt" <= $2`,
          [order.id, at],
        );

        // 2. Excluir domiciliarios que ya rechazaron este pedido o tienen una oferta PENDING vigente.
        const excludedResult = await client.query<{ courierId: string }>(
          `SELECT DISTINCT "courierId"
           FROM dispatch_offers
           WHERE "orderId" = $1
             AND status IN ('DECLINED', 'PENDING')`,
          [order.id],
        );
        const excludeCourierIds = excludedResult.rows.map((r) => r.courierId);

        // 3. Calcular siguiente oleada y radio acotado por maxRadiusMeters.
        const nextWave = Math.max(1, order.searchWave) + 1;
        const radius = computeWaveRadius(
          order.offerRadiusMeters,
          order.radiusGrowthMeters,
          order.maxRadiusMeters,
          nextWave,
        );
        const nonMotorRadius =
          order.nonMotorOfferRadiusMeters ?? DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS;

        let courierIds: string[];
        if (this.geo !== undefined) {
          courierIds = await this.geo.listEligibleForPolicy(
            order.branchId,
            radius,
            order.maxOffersPerWave,
            {
              freshnessSeconds: order.locationFreshnessSeconds,
              nonMotorOfferRadiusMeters: nonMotorRadius,
              excludeCourierIds,
            },
            client,
          );
        } else {
          const excludedSet = new Set(excludeCourierIds);
          const candidateResult = await client.query<{ id: string }>(CANDIDATE_SQL, [
            order.branchId,
            order.locationFreshnessSeconds,
            radius,
            nonMotorRadius,
          ]);
          courierIds = candidateResult.rows
            .map((r) => r.id)
            .filter((cid) => !excludedSet.has(cid))
            .slice(0, Math.max(0, order.maxOffersPerWave));
        }

        // 4. Emitir ofertas de la nueva oleada y encolar notificaciones.
        // ORDEN 076: revalidar con cerrojo (FOR SHARE ... SKIP LOCKED) que el courier siga
        // APPROVED y AVAILABLE justo antes de insertar la oferta; si está bloqueado o suspendido, saltarlo.
        for (const courierId of courierIds) {
          const courier = await client.query<{ userId: string; status: string; state: string }>(
            `SELECT c."userId", c.status::text AS status, a.state::text AS state
             FROM couriers c
             JOIN courier_availabilities a ON a."courierId" = c.id
             WHERE c.id = $1
             FOR SHARE OF c, a SKIP LOCKED`,
            [courierId],
          );
          const lockedCourier = courier.rows[0];
          if (
            lockedCourier === undefined ||
            lockedCourier.status !== "APPROVED" ||
            lockedCourier.state !== "AVAILABLE"
          ) {
            continue;
          }
          const courierUserId = lockedCourier.userId;
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO dispatch_offers (
               id, "orderId", "courierId", wave, status, "expiresAt", "createdAt"
             ) VALUES (
               gen_random_uuid(), $1, $2, $3, 'PENDING',
               $4::timestamptz + ($5::int * interval '1 second'), now()
             )
             ON CONFLICT ("orderId", "courierId", wave) DO NOTHING
             RETURNING id`,
            [order.id, courierId, nextWave, at, order.openOfferTtlSeconds],
          );
          const offerId = inserted.rows[0]?.id;
          if (offerId === undefined) {
            continue;
          }
          createdOffers += 1;
          await client.query(
            `INSERT INTO notification_outbox (
               id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
             ) VALUES (
               gen_random_uuid(), $1, 'open_offer', $2::jsonb, 'PENDING', 0, now(), now()
             )`,
            [courierUserId, JSON.stringify({ offerId, orderId: order.id, wave: nextWave })],
          );
        }

        // 5. Actualizar searchWave y programar siguiente oleada (o null si ya supera seekingExpiresAt).
        const seekingExpiresAt =
          order.seekingExpiresAt instanceof Date
            ? order.seekingExpiresAt
            : new Date(order.seekingExpiresAt);
        const nextWaveAt = computeNextWaveAt(at, seekingExpiresAt, order.waveIntervalSeconds);

        await client.query(
          `UPDATE orders
           SET "searchWave" = $2,
               "nextWaveAt" = $3,
               "updatedAt" = now()
           WHERE id = $1 AND status = 'SEEKING_COURIER'`,
          [order.id, nextWave, nextWaveAt],
        );
        advancedOrders += 1;
      }

      await client.query("COMMIT");
      return { advancedOrders, createdOffers };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

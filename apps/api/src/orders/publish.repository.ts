import { requireRestaurantTerms } from "./restaurant-terms-gate.js";
import { Injectable } from "@nestjs/common";
import { GeoRepository } from "../geo/geo.repository.js";
import { SubscriptionRepository } from "../subscriptions/subscription.repository.js";
import { TariffRepository } from "../tariffs/tariff.repository.js";
import { Database } from "../database.js";
import { redactDiff } from "../audit/redact-diff.js";
import {
  recordCustomerDataDeclaration,
  type CustomerDataDeclarationMeta,
} from "./customer-data-declaration.js";
import { canTransition } from "./order-machine.js";
import {
  buildOrderSearchStatus,
  computeNextWaveAt,
  DEFAULT_MAX_RADIUS_METERS,
  DEFAULT_RADIUS_GROWTH_METERS,
  DEFAULT_WAVE_INTERVAL_SECONDS,
  type OrderSearchStatus,
} from "./wave-search.js";

export type PublishedOrder = {
  id: string;
  status: "SEEKING_COURIER";
  deliveryFeeCop: number;
  offer: { id: string; status: "PENDING"; wave: 1 };
};

/**
 * ORDEN 040 (L4-A): la tarifa publicada es el valor MÍNIMO del domicilio. El restaurante registra el
 * valor acordado entre el cliente y el domiciliario, que puede ser mayor, nunca menor. DOMIGOO solo
 * lo registra: no lo cobra ni lo recauda.
 */
export type BelowMinimumFee = {
  kind: "below_minimum";
  minimumFeeCop: number;
  agreedFeeCop: number;
};

export type OpenWave = {
  id: string;
  status: "SEEKING_COURIER";
  deliveryFeeCop: number;
  offers: { id: string; status: "PENDING"; wave: number }[];
  search: OrderSearchStatus;
};

@Injectable()
export class PublishRepository {
  constructor(
    private readonly database: Database,
    private readonly tariffs: TariffRepository,
    private readonly geo: GeoRepository,
    private readonly subscriptions: SubscriptionRepository,
  ) {}

  async publishDirect(input: {
    orderId: string;
    userId: string;
    courierId: string;
    customerName: string;
    customerPhone: string;
    dropoffAddress: string;
    longitude: number;
    latitude: number;
    at: Date;
    /** ORDEN 041: el controlador solo llama aquí si el restaurante marcó la declaración. */
    customerDataDeclaration: CustomerDataDeclarationMeta;
    acceptedRestaurantTermsId?: string;
  }): Promise<
    PublishedOrder | "missing" | "blocked" | BelowMinimumFee | "ineligible" | "unpriced"
  > {
    if (!canTransition("DRAFT", "SEEKING_COURIER")) {
      return "missing";
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const order = await client.query<{
        restaurantId: string;
        branchId: string;
        deliveryFeeCop: number;
        paymentMethod: string | null;
        longitude: number;
        latitude: number;
      }>(
        `SELECT o."restaurantId", o."branchId", o."deliveryFeeCop", o."paymentMethod"::text AS "paymentMethod",
                ST_X(b.location::geometry)::float8 AS longitude,
                ST_Y(b.location::geometry)::float8 AS latitude
         FROM orders o
         JOIN branches b ON b.id = o."branchId"
         JOIN restaurants r ON r.id = o."restaurantId"
         JOIN restaurant_memberships m ON m."restaurantId" = o."restaurantId"
         WHERE o.id = $1 AND o.status = 'DRAFT' AND m."userId" = $2 AND m.status = 'ACTIVE'
           AND r.status NOT IN ('SUSPENDED', 'CLOSED')
           AND m.role IN ('OWNER', 'MANAGER', 'OPERATOR')
           AND r.status = 'ACTIVE'
           AND b.status = 'ACTIVE'
         FOR UPDATE OF o`,
        [input.orderId, input.userId],
      );
      const current = order.rows[0];
      if (current === undefined || current.paymentMethod === null) {
        await client.query("ROLLBACK");
        return "missing";
      }
      await requireRestaurantTerms(client, {
        userId: input.userId,
        acceptedDocumentId: input.acceptedRestaurantTermsId,
        meta: input.customerDataDeclaration,
      });
      const allowed = await this.subscriptions.canDispatch(current.restaurantId, input.at, client);
      if (!allowed) {
        await client.query("ROLLBACK");
        return "blocked";
      }
      const policy = await client.query<{
        id: string;
        radius: number;
        nonMotorRadius?: number | null;
        seeking: number;
        directTtl: number;
      }>(
        `SELECT id, "offerRadiusMeters" AS radius,
                "nonMotorOfferRadiusMeters" AS "nonMotorRadius",
                "seekingTtlSeconds" AS seeking,
                "directOfferTtlSeconds" AS "directTtl"
         FROM operations_policies WHERE status = 'PUBLISHED' LIMIT 1`,
      );
      const published = policy.rows[0];
      if (published === undefined) {
        await client.query("ROLLBACK");
        return "unpriced";
      }
      const quote = await this.tariffs.quote(
        {
          origin: { longitude: current.longitude, latitude: current.latitude },
          destination: { longitude: input.longitude, latitude: input.latitude },
          at: input.at,
        },
        client,
      );
      if (quote === null) {
        await client.query("ROLLBACK");
        return "unpriced";
      }
      if (current.deliveryFeeCop < quote.deliveryFeeCop) {
        await client.query("ROLLBACK");
        return {
          kind: "below_minimum",
          minimumFeeCop: quote.deliveryFeeCop,
          agreedFeeCop: current.deliveryFeeCop,
        };
      }
      const eligible = await this.geo.isEligible(
        current.branchId,
        input.courierId,
        published.radius,
        client,
        published.nonMotorRadius ?? undefined,
      );
      if (!eligible) {
        await client.query("ROLLBACK");
        return "ineligible";
      }
      const courier = await client.query<{ userId: string }>(
        `SELECT "userId" FROM couriers WHERE id = $1`,
        [input.courierId],
      );
      const courierUserId = courier.rows[0]?.userId;
      if (courierUserId === undefined) {
        await client.query("ROLLBACK");
        return "ineligible";
      }
      await client.query(
        `UPDATE orders SET
           status = 'SEEKING_COURIER',
           "dispatchMode" = 'DIRECT',
           "customerName" = $2,
           "customerPhoneE164" = $3,
           "dropoffAddress" = $4,
           "dropoffLocation" = ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
           "pickupLocation" = (SELECT location FROM branches WHERE id = orders."branchId"),
           "operationsPolicyId" = $7,
           "seekingExpiresAt" = now() + ($8::int * interval '1 second'),
           "searchWave" = 1,
           "nextWaveAt" = NULL,
           "updatedAt" = now()
         WHERE id = $1`,
        [
          input.orderId,
          input.customerName,
          input.customerPhone,
          input.dropoffAddress,
          input.longitude,
          input.latitude,
          published.id,
          published.seeking,
        ],
      );
      await client.query(
        `INSERT INTO tariff_quotes (
           id, "orderId", "tariffVersionId", "zoneCode", "distanceMeters", "deliveryFeeCop", breakdown, "createdAt"
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5, $6::jsonb, now()
         )`,
        [
          input.orderId,
          quote.versionId,
          quote.zoneCode,
          quote.distanceMeters,
          quote.deliveryFeeCop,
          JSON.stringify({
            distanceMeters: quote.distanceMeters,
            deliveryFeeCop: quote.deliveryFeeCop,
            minimumFeeCop: quote.deliveryFeeCop,
            agreedFeeCop: current.deliveryFeeCop,
          }),
        ],
      );
      const offer = await client.query<{ id: string }>(
        `INSERT INTO dispatch_offers (
           id, "orderId", "courierId", wave, status, "expiresAt", "createdAt"
         ) VALUES (
           gen_random_uuid(), $1, $2, 1, 'PENDING', now() + ($3::int * interval '1 second'), now()
         ) RETURNING id`,
        [input.orderId, input.courierId, published.directTtl],
      );
      const offerId = offer.rows[0]?.id;
      if (offerId === undefined) {
        throw new Error("No se pudo crear la oferta");
      }
      await client.query(
        `INSERT INTO notification_outbox (
           id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
         ) VALUES (
           gen_random_uuid(), $1, 'direct_offer', $2::jsonb, 'PENDING', 0, now(), now()
         )`,
        [
          courierUserId,
          JSON.stringify({
            offerId,
            orderId: input.orderId,
            deliveryFeeCop: current.deliveryFeeCop,
          }),
        ],
      );
      await client.query(
        `INSERT INTO order_events (
           id, "orderId", "fromStatus", "toStatus", "actorKind", "actorId", "createdAt"
         ) VALUES (
           gen_random_uuid(), $1, 'DRAFT', 'SEEKING_COURIER', 'RESTAURANT', $2, now()
         )`,
        [input.orderId, input.userId],
      );
      const diff = redactDiff({
        from: "DRAFT",
        to: "SEEKING_COURIER",
        offerId,
        minimumFeeCop: quote.deliveryFeeCop,
        agreedFeeCop: current.deliveryFeeCop,
      });
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'RESTAURANT', 'order.published', 'order', $2, $3::jsonb, now())`,
        [input.userId, input.orderId, JSON.stringify(diff)],
      );
      await recordCustomerDataDeclaration(client, {
        orderId: input.orderId,
        branchId: current.branchId,
        userId: input.userId,
        meta: input.customerDataDeclaration,
      });
      await client.query("COMMIT");
      return {
        id: input.orderId,
        status: "SEEKING_COURIER",
        deliveryFeeCop: current.deliveryFeeCop,
        offer: { id: offerId, status: "PENDING", wave: 1 },
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async publishOpen(input: {
    orderId: string;
    userId: string;
    customerName: string;
    customerPhone: string;
    dropoffAddress: string;
    longitude: number;
    latitude: number;
    at: Date;
    /** ORDEN 041: el controlador solo llama aquí si el restaurante marcó la declaración. */
    customerDataDeclaration: CustomerDataDeclarationMeta;
    acceptedRestaurantTermsId?: string;
  }): Promise<OpenWave | "missing" | "blocked" | BelowMinimumFee | "unpriced"> {
    if (!canTransition("DRAFT", "SEEKING_COURIER")) {
      return "missing";
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const order = await client.query<{
        restaurantId: string;
        branchId: string;
        deliveryFeeCop: number;
        paymentMethod: string | null;
        longitude: number;
        latitude: number;
      }>(
        `SELECT o."restaurantId", o."branchId", o."deliveryFeeCop", o."paymentMethod"::text AS "paymentMethod",
                ST_X(b.location::geometry)::float8 AS longitude,
                ST_Y(b.location::geometry)::float8 AS latitude
         FROM orders o
         JOIN branches b ON b.id = o."branchId"
         JOIN restaurants r ON r.id = o."restaurantId"
         JOIN restaurant_memberships m ON m."restaurantId" = o."restaurantId"
         WHERE o.id = $1 AND o.status = 'DRAFT' AND m."userId" = $2 AND m.status = 'ACTIVE'
           AND r.status NOT IN ('SUSPENDED', 'CLOSED')
           AND m.role IN ('OWNER', 'MANAGER', 'OPERATOR')
           AND r.status = 'ACTIVE' AND b.status = 'ACTIVE'
         FOR UPDATE OF o`,
        [input.orderId, input.userId],
      );
      const current = order.rows[0];
      if (current === undefined || current.paymentMethod === null) {
        await client.query("ROLLBACK");
        return "missing";
      }
      await requireRestaurantTerms(client, {
        userId: input.userId,
        acceptedDocumentId: input.acceptedRestaurantTermsId,
        meta: input.customerDataDeclaration,
      });
      const allowed = await this.subscriptions.canDispatch(current.restaurantId, input.at, client);
      if (!allowed) {
        await client.query("ROLLBACK");
        return "blocked";
      }
      const policy = await client.query<{
        id: string;
        radius: number;
        nonMotorRadius?: number | null;
        seeking: number;
        openTtl: number;
        waveCap: number;
        waveInterval?: number;
        radiusGrowth?: number;
        maxRadius?: number;
      }>(
        `SELECT id, "offerRadiusMeters" AS radius,
                "nonMotorOfferRadiusMeters" AS "nonMotorRadius",
                "seekingTtlSeconds" AS seeking,
                "openOfferTtlSeconds" AS "openTtl", "maxOffersPerWave" AS "waveCap",
                "waveIntervalSeconds" AS "waveInterval",
                "radiusGrowthMeters" AS "radiusGrowth",
                "maxRadiusMeters" AS "maxRadius"
         FROM operations_policies WHERE status = 'PUBLISHED' LIMIT 1`,
      );
      const published = policy.rows[0];
      if (published === undefined || published.waveCap < 1) {
        await client.query("ROLLBACK");
        return "unpriced";
      }
      const waveInterval = published.waveInterval ?? DEFAULT_WAVE_INTERVAL_SECONDS;
      const radiusGrowth = published.radiusGrowth ?? DEFAULT_RADIUS_GROWTH_METERS;
      const maxRadius = Math.max(
        published.maxRadius ?? DEFAULT_MAX_RADIUS_METERS,
        published.radius,
      );
      const quote = await this.tariffs.quote(
        {
          origin: { longitude: current.longitude, latitude: current.latitude },
          destination: { longitude: input.longitude, latitude: input.latitude },
          at: input.at,
        },
        client,
      );
      if (quote === null) {
        await client.query("ROLLBACK");
        return "unpriced";
      }
      if (current.deliveryFeeCop < quote.deliveryFeeCop) {
        await client.query("ROLLBACK");
        return {
          kind: "below_minimum",
          minimumFeeCop: quote.deliveryFeeCop,
          agreedFeeCop: current.deliveryFeeCop,
        };
      }
      // ORDEN 058: si no hay candidatos en la oleada 1, el pedido igual pasa a SEEKING_COURIER
      // con searchWave = 1 y nextWaveAt programada; el avance de oleadas ampliará la búsqueda.
      const courierIds = await this.geo.listEligible(
        current.branchId,
        published.radius,
        published.waveCap,
        client,
        published.nonMotorRadius ?? undefined,
      );
      const updatedOrder = await client.query<{
        seekingExpiresAt: Date | string;
        nextWaveAt: Date | string | null;
      }>(
        `UPDATE orders SET
           status = 'SEEKING_COURIER',
           "dispatchMode" = 'OPEN',
           "customerName" = $2,
           "customerPhoneE164" = $3,
           "dropoffAddress" = $4,
           "dropoffLocation" = ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
           "pickupLocation" = (SELECT location FROM branches WHERE id = orders."branchId"),
           "operationsPolicyId" = $7,
           "seekingExpiresAt" = now() + ($8::int * interval '1 second'),
           "searchWave" = 1,
           "nextWaveAt" = CASE
             WHEN $9::int < $8::int THEN now() + ($9::int * interval '1 second')
             ELSE NULL
           END,
           "updatedAt" = now()
         WHERE id = $1
         RETURNING "seekingExpiresAt", "nextWaveAt"`,
        [
          input.orderId,
          input.customerName,
          input.customerPhone,
          input.dropoffAddress,
          input.longitude,
          input.latitude,
          published.id,
          published.seeking,
          waveInterval,
        ],
      );
      await client.query(
        `INSERT INTO tariff_quotes (
           id, "orderId", "tariffVersionId", "zoneCode", "distanceMeters", "deliveryFeeCop", breakdown, "createdAt"
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::jsonb, now())`,
        [
          input.orderId,
          quote.versionId,
          quote.zoneCode,
          quote.distanceMeters,
          quote.deliveryFeeCop,
          JSON.stringify({
            distanceMeters: quote.distanceMeters,
            deliveryFeeCop: quote.deliveryFeeCop,
            minimumFeeCop: quote.deliveryFeeCop,
            agreedFeeCop: current.deliveryFeeCop,
          }),
        ],
      );
      const offers: { id: string; status: "PENDING"; wave: number }[] = [];
      for (const courierId of courierIds) {
        const courier = await client.query<{ userId: string }>(
          `SELECT "userId" FROM couriers WHERE id = $1`,
          [courierId],
        );
        const courierUserId = courier.rows[0]?.userId;
        if (courierUserId === undefined) {
          continue;
        }
        const offer = await client.query<{ id: string }>(
          `INSERT INTO dispatch_offers (
             id, "orderId", "courierId", wave, status, "expiresAt", "createdAt"
           ) VALUES (
             gen_random_uuid(), $1, $2, 1, 'PENDING', now() + ($3::int * interval '1 second'), now()
           ) RETURNING id`,
          [input.orderId, courierId, published.openTtl],
        );
        const offerId = offer.rows[0]?.id;
        if (offerId === undefined) {
          throw new Error("No se pudo crear la oferta");
        }
        offers.push({ id: offerId, status: "PENDING", wave: 1 });
        await client.query(
          `INSERT INTO notification_outbox (
             id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
           ) VALUES (
             gen_random_uuid(), $1, 'open_offer', $2::jsonb, 'PENDING', 0, now(), now()
           )`,
          [courierUserId, JSON.stringify({ offerId, orderId: input.orderId, wave: 1 })],
        );
      }
      await client.query(
        `INSERT INTO order_events (
           id, "orderId", "fromStatus", "toStatus", "actorKind", "actorId", "createdAt"
         ) VALUES (gen_random_uuid(), $1, 'DRAFT', 'SEEKING_COURIER', 'RESTAURANT', $2, now())`,
        [input.orderId, input.userId],
      );
      const diff = redactDiff({
        from: "DRAFT",
        to: "SEEKING_COURIER",
        offers: offers.length,
        searchWave: 1,
        minimumFeeCop: quote.deliveryFeeCop,
        agreedFeeCop: current.deliveryFeeCop,
      });
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'RESTAURANT', 'order.published', 'order', $2, $3::jsonb, now())`,
        [input.userId, input.orderId, JSON.stringify(diff)],
      );
      await recordCustomerDataDeclaration(client, {
        orderId: input.orderId,
        branchId: current.branchId,
        userId: input.userId,
        meta: input.customerDataDeclaration,
      });
      await client.query("COMMIT");

      const fallbackExpiresAt = new Date(input.at.getTime() + published.seeking * 1000);
      const fallbackNextWaveAt = computeNextWaveAt(input.at, fallbackExpiresAt, waveInterval);
      const dbTiming = updatedOrder.rows[0];
      const search = buildOrderSearchStatus({
        dispatchMode: "OPEN",
        searchWave: 1,
        nextWaveAt: dbTiming !== undefined ? dbTiming.nextWaveAt : fallbackNextWaveAt,
        seekingExpiresAt: dbTiming !== undefined ? dbTiming.seekingExpiresAt : fallbackExpiresAt,
        offerRadiusMeters: published.radius,
        radiusGrowthMeters: radiusGrowth,
        maxRadiusMeters: maxRadius,
        waveIntervalSeconds: waveInterval,
        seekingTtlSeconds: published.seeking,
        offersPending: offers.length,
      });

      return {
        id: input.orderId,
        status: "SEEKING_COURIER",
        deliveryFeeCop: current.deliveryFeeCop,
        offers,
        search,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

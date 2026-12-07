import {
  restaurantCourierView,
  type RestaurantCourierView,
} from "../couriers/restaurant-courier-view.js";
import { randomBytes } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { APP_ENV, defaultPinEnv, type AppEnv } from "../config/env.js";
import { Database } from "../database.js";
import { mapPublicCancelReasonCode, type PublicCancelReasonCode } from "./cancel-reason.js";
import { decryptPin } from "./pin-crypto.js";
import { buildOrderSearchStatus, type OrderSearchStatus } from "./wave-search.js";

const METHODS = new Set(["CASH", "NEQUI", "DAVIPLATA", "TRANSFER"]);
const RESTAURANT_PICKUP_PIN_STATUSES = new Set(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"]);
const COURIER_PRE_PICKUP_STATUSES = new Set(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"]);

export type DraftOrder = {
  id: string;
  status: string;
  foodAmountCop: number;
  deliveryFeeCop: number;
  paymentMethod: string;
};

const TERMINAL_STATUSES = new Set([
  "DELIVERED",
  "EXPIRED",
  "CANCELLED_RESTAURANT",
  "CANCELLED_COURIER",
  "CANCELLED_ADMIN",
  "FAILED",
]);

export type OrderEventItem = {
  id: string;
  fromStatus: string;
  toStatus: string;
  actorKind: string;
  createdAt: string;
};

export type RestaurantOrderView = {
  id: string;
  referenceCode: string;
  status: string;
  foodAmountCop: number;
  deliveryFeeCop: number;
  /** Valor acordado del domicilio: quién y cuándo lo registró (ORDEN 040). Solo es un registro. */
  deliveryFeeSetAt: string | null;
  /** Tarifa mínima publicada que se congeló al publicar (null mientras sea borrador). */
  minimumDeliveryFeeCop: number | null;
  paymentMethod: string | null;
  customerName: string | null;
  customerPhone: string | null;
  dropoffAddress: string | null;
  pickupPin?: string;
  courier?: RestaurantCourierView | null;
  /** ORDEN 076: código seguro de cancelación ("COURIER_UNAVAILABLE" o null; sin datos internos). */
  cancelReasonCode: PublicCancelReasonCode | null;
  /** ORDEN 058: estado de búsqueda por oleadas, solo presente cuando status === "SEEKING_COURIER". */
  search?: OrderSearchStatus;
  events: OrderEventItem[];
};

export type CourierOrderView = {
  id: string;
  referenceCode: string;
  status: string;
  restaurantName?: string;
  branchName?: string;
  pickupAddress?: string;
  restaurantPhone?: string;
  pickupLongitude?: number;
  pickupLatitude?: number;
  deliveryFeeCop: number;
  paymentMethod: string | null;
  customerName: string | null;
  customerPhone?: string;
  dropoffAddress: string | null;
  dropoffLongitude?: number;
  dropoffLatitude?: number;
  events: OrderEventItem[];
};

export type MyOrderSummary = {
  id: string;
  referenceCode: string;
  status: string;
  restaurantName?: string;
  branchName: string;
  pickupAddress?: string;
  restaurantPhone?: string;
  pickupLongitude?: number;
  pickupLatitude?: number;
  foodAmountCop?: number;
  deliveryFeeCop: number;
  paymentMethod: string | null;
  customerName: string | null;
  customerPhone?: string;
  dropoffAddress: string | null;
  dropoffLongitude?: number;
  dropoffLatitude?: number;
  pickupPin?: string;
  courier?: RestaurantCourierView | null;
  /** ORDEN 076: código seguro de cancelación ("COURIER_UNAVAILABLE" o null), solo en vista de restaurante. */
  cancelReasonCode?: PublicCancelReasonCode | null;
  /** ORDEN 058: estado de búsqueda por oleadas, solo en vista de restaurante y status === "SEEKING_COURIER". */
  search?: OrderSearchStatus;
  createdAt: string;
};

export type AdminOrderView = RestaurantOrderView & {
  assignedCourierId: string | null;
  deliveryFeeSetById: string | null;
};

function isFiniteCoord(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * ORDEN 056: proyección de datos de recogida, teléfonos y coordenadas para el domiciliario asignado.
 * - `restaurantPhone` y `pickupLongitude`/`pickupLatitude`: solo en ACCEPTED, ARRIVING_PICKUP o AT_PICKUP.
 * - `customerPhone` y `dropoffLongitude`/`dropoffLatitude`: solo en estados no terminales desde ACCEPTED.
 * - En estados terminales: sin teléfonos ni coordenadas.
 */
function buildCourierDeliveryFields(row: {
  status: string;
  restaurantName?: string | null;
  branchName?: string | null;
  pickupAddress?: string | null;
  restaurantPhone?: string | null;
  customerPhoneE164?: string | null;
  pickupLongitude?: number | null;
  pickupLatitude?: number | null;
  dropoffLongitude?: number | null;
  dropoffLatitude?: number | null;
}): {
  restaurantName?: string;
  branchName?: string;
  pickupAddress?: string;
  restaurantPhone?: string;
  customerPhone?: string;
  pickupLongitude?: number;
  pickupLatitude?: number;
  dropoffLongitude?: number;
  dropoffLatitude?: number;
} {
  const isPrePickup = COURIER_PRE_PICKUP_STATUSES.has(row.status);
  const isActiveAssigned =
    !TERMINAL_STATUSES.has(row.status) &&
    row.status !== "DRAFT" &&
    row.status !== "SEEKING_COURIER";

  const restaurantName = nonEmptyText(row.restaurantName);
  const branchName = nonEmptyText(row.branchName);
  const pickupAddress = nonEmptyText(row.pickupAddress);
  const restaurantPhone = isPrePickup ? nonEmptyText(row.restaurantPhone) : undefined;
  const customerPhone = isActiveAssigned ? nonEmptyText(row.customerPhoneE164) : undefined;
  const pickupCoords =
    isPrePickup && isFiniteCoord(row.pickupLongitude) && isFiniteCoord(row.pickupLatitude)
      ? { pickupLongitude: row.pickupLongitude, pickupLatitude: row.pickupLatitude }
      : {};
  const dropoffCoords =
    isActiveAssigned && isFiniteCoord(row.dropoffLongitude) && isFiniteCoord(row.dropoffLatitude)
      ? { dropoffLongitude: row.dropoffLongitude, dropoffLatitude: row.dropoffLatitude }
      : {};

  return {
    ...(restaurantName !== undefined ? { restaurantName } : {}),
    ...(branchName !== undefined ? { branchName } : {}),
    ...(pickupAddress !== undefined ? { pickupAddress } : {}),
    ...(restaurantPhone !== undefined ? { restaurantPhone } : {}),
    ...(customerPhone !== undefined ? { customerPhone } : {}),
    ...pickupCoords,
    ...dropoffCoords,
  };
}

function isoOrNull(value: Date | string | null): string | null {
  if (value === null) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : value;
}

export type OrderViewResult =
  | { kind: "ok"; order: RestaurantOrderView | CourierOrderView | AdminOrderView }
  | { kind: "missing" };

@Injectable()
export class OrderRepository {
  private readonly pinEnv: Pick<AppEnv, "pinPepper" | "appEncryptionKey">;

  constructor(
    private readonly database: Database,
    @Optional() @Inject(APP_ENV) env?: AppEnv,
  ) {
    this.pinEnv = env ?? defaultPinEnv();
  }

  async createDraft(input: {
    userId: string;
    branchId: string;
    foodAmountCop: number;
    deliveryFeeCop: number;
    paymentMethod: string;
  }): Promise<DraftOrder | "missing" | "invalid"> {
    if (!METHODS.has(input.paymentMethod) || input.foodAmountCop < 0 || input.deliveryFeeCop < 0) {
      return "invalid";
    }
    const branch = await this.database.pool.query<{ restaurantId: string }>(
      `SELECT e."restaurantId"
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurants r ON r.id = e."restaurantId"
       JOIN restaurant_memberships m ON m."restaurantId" = e."restaurantId"
       WHERE b.id = $1 AND m."userId" = $2 AND m.status = 'ACTIVE'
         AND r.status NOT IN ('SUSPENDED', 'CLOSED')
         AND m.role IN ('OWNER', 'MANAGER', 'OPERATOR')
         AND r.status = 'ACTIVE'
         AND b.status = 'ACTIVE'`,
      [input.branchId, input.userId],
    );
    const restaurantId = branch.rows[0]?.restaurantId;
    if (restaurantId === undefined) {
      return "missing";
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const created = await this.database.pool.query<DraftOrder>(
          `INSERT INTO orders (
             id, "referenceCode", "restaurantId", "branchId", "createdById", status,
             "foodAmountCop", "deliveryFeeCop", "deliveryFeeSetById", "deliveryFeeSetAt",
             "paymentMethod", "createdAt", "updatedAt"
           ) VALUES (
             gen_random_uuid(), $1, $2, $3, $4, 'DRAFT', $5, $6, $4, now(), $7::"PaymentMethod", now(), now()
           )
           RETURNING id, status::text AS status, "foodAmountCop", "deliveryFeeCop", "paymentMethod"::text AS "paymentMethod"`,
          [
            referenceCode(),
            restaurantId,
            input.branchId,
            input.userId,
            input.foodAmountCop,
            input.deliveryFeeCop,
            input.paymentMethod,
          ],
        );
        const row = created.rows[0];
        if (row === undefined) {
          throw new Error("No se pudo crear el borrador");
        }
        return { ...row, status: "DRAFT" };
      } catch (error) {
        if (pgCode(error) !== "23505") {
          throw error;
        }
      }
    }
    throw new Error("No se pudo asignar un código de pedido");
  }

  async findForMember(id: string, userId: string): Promise<DraftOrder | null> {
    const result = await this.database.pool.query<DraftOrder>(
      `SELECT o.id, o.status::text AS status, o."foodAmountCop", o."deliveryFeeCop",
              o."paymentMethod"::text AS "paymentMethod"
       FROM orders o
       JOIN restaurant_memberships m ON m."restaurantId" = o."restaurantId"
       WHERE o.id = $1 AND m."userId" = $2 AND m.status = 'ACTIVE'`,
      [id, userId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    return row;
  }

  private restaurantCourier(row: {
    status: string;
    courierFirstName?: string | null;
    courierLastName?: string | null;
    courierVehicleType?: string | null;
  }): RestaurantCourierView | null {
    if (
      ![
        "ACCEPTED",
        "ARRIVING_PICKUP",
        "AT_PICKUP",
        "PICKED_UP",
        "AT_DROPOFF",
        "DELIVERED",
      ].includes(row.status)
    )
      return null;
    return restaurantCourierView(row.courierFirstName, row.courierLastName, row.courierVehicleType);
  }

  async findOrderView(id: string, userId: string): Promise<OrderViewResult> {
    const orderResult = await this.database.pool.query<{
      id: string;
      referenceCode: string;
      restaurantId: string;
      status: string;
      dispatchMode?: string | null;
      foodAmountCop: number;
      deliveryFeeCop: number;
      paymentMethod: string | null;
      assignedCourierId: string | null;
      courierFirstName?: string | null;
      courierLastName?: string | null;
      courierVehicleType?: string | null;
      customerName: string | null;
      customerPhoneE164: string | null;
      dropoffAddress: string | null;
      pickupPinCiphertext: string | null;
      deliveryFeeSetById: string | null;
      deliveryFeeSetAt: Date | string | null;
      minimumDeliveryFeeCop: number | null;
      cancelReason?: string | null;
      searchWave?: number | null;
      nextWaveAt?: Date | string | null;
      seekingExpiresAt?: Date | string | null;
      offerRadiusMeters?: number | null;
      radiusGrowthMeters?: number | null;
      maxRadiusMeters?: number | null;
      waveIntervalSeconds?: number | null;
      seekingTtlSeconds?: number | null;
      offersPending?: number | string | null;
      restaurantName?: string | null;
      branchName?: string | null;
      pickupAddress?: string | null;
      restaurantPhone?: string | null;
      pickupLongitude?: number | null;
      pickupLatitude?: number | null;
      dropoffLongitude?: number | null;
      dropoffLatitude?: number | null;
    }>(
      `SELECT o.id, o."referenceCode", o."restaurantId", o.status::text AS status,
              o."dispatchMode"::text AS "dispatchMode",
              o."foodAmountCop", o."deliveryFeeCop", o."paymentMethod"::text AS "paymentMethod",
              c."firstName" AS "courierFirstName", c."lastName" AS "courierLastName",
              v.type::text AS "courierVehicleType",
              o."assignedCourierId", o."customerName", o."customerPhoneE164", o."dropoffAddress",
              o."pickupPinCiphertext", o."deliveryFeeSetById", o."deliveryFeeSetAt",
              (SELECT q."deliveryFeeCop" FROM tariff_quotes q WHERE q."orderId" = o.id) AS "minimumDeliveryFeeCop",
              o."cancelReason",
              o."searchWave", o."nextWaveAt", o."seekingExpiresAt",
              p."offerRadiusMeters", p."radiusGrowthMeters", p."maxRadiusMeters",
              p."waveIntervalSeconds", p."seekingTtlSeconds",
              (SELECT count(*)::int FROM dispatch_offers d
               WHERE d."orderId" = o.id AND d.status = 'PENDING' AND d."expiresAt" > now()) AS "offersPending",
              r."tradeName" AS "restaurantName",
              b.name AS "branchName",
              b."addressLine" AS "pickupAddress",
              r."phoneE164" AS "restaurantPhone",
              ST_X(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLongitude",
              ST_Y(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLatitude",
              ST_X(o."dropoffLocation"::geometry)::float8 AS "dropoffLongitude",
              ST_Y(o."dropoffLocation"::geometry)::float8 AS "dropoffLatitude"
       FROM orders o
       LEFT JOIN branches b ON b.id = o."branchId"
       LEFT JOIN restaurants r ON r.id = o."restaurantId"
       LEFT JOIN couriers c ON c.id = o."assignedCourierId"
       LEFT JOIN vehicles v ON v."courierId" = c.id
       LEFT JOIN operations_policies p ON p.id = o."operationsPolicyId"
       WHERE o.id = $1`,
      [id],
    );
    const order = orderResult.rows[0];
    if (order === undefined) {
      return { kind: "missing" };
    }

    const memberResult = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM restaurant_memberships
       WHERE "restaurantId" = $1 AND "userId" = $2 AND status = 'ACTIVE'`,
      [order.restaurantId, userId],
    );
    const isRestaurantMember = memberResult.rows[0] !== undefined;

    if (isRestaurantMember) {
      const events = await this.listEvents(id);
      const pickupPin =
        RESTAURANT_PICKUP_PIN_STATUSES.has(order.status) && order.pickupPinCiphertext !== null
          ? decryptPin(order.pickupPinCiphertext, order.id, "PICKUP", this.pinEnv.appEncryptionKey)
          : undefined;
      const search =
        order.status === "SEEKING_COURIER"
          ? buildOrderSearchStatus({
              dispatchMode: order.dispatchMode,
              searchWave: order.searchWave,
              nextWaveAt: order.nextWaveAt,
              seekingExpiresAt: order.seekingExpiresAt,
              offerRadiusMeters: order.offerRadiusMeters,
              radiusGrowthMeters: order.radiusGrowthMeters,
              maxRadiusMeters: order.maxRadiusMeters,
              waveIntervalSeconds: order.waveIntervalSeconds,
              seekingTtlSeconds: order.seekingTtlSeconds,
              offersPending: order.offersPending,
            })
          : undefined;
      return {
        kind: "ok",
        order: {
          id: order.id,
          referenceCode: order.referenceCode,
          status: order.status,
          foodAmountCop: order.foodAmountCop,
          deliveryFeeCop: order.deliveryFeeCop,
          deliveryFeeSetAt: isoOrNull(order.deliveryFeeSetAt),
          minimumDeliveryFeeCop: order.minimumDeliveryFeeCop,
          paymentMethod: order.paymentMethod,
          customerName: order.customerName,
          customerPhone: order.customerPhoneE164,
          dropoffAddress: order.dropoffAddress,
          ...(pickupPin !== undefined ? { pickupPin } : {}),
          cancelReasonCode: mapPublicCancelReasonCode(order.cancelReason),
          courier: this.restaurantCourier(order),
          ...(search !== undefined ? { search } : {}),
          events,
        },
      };
    }

    const courierResult = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM couriers WHERE "userId" = $1`,
      [userId],
    );
    const courier = courierResult.rows[0];
    if (courier !== undefined && order.assignedCourierId === courier.id) {
      const events = await this.listEvents(id);
      const courierFields = buildCourierDeliveryFields(order);
      const courierView: CourierOrderView = {
        id: order.id,
        referenceCode: order.referenceCode,
        status: order.status,
        deliveryFeeCop: order.deliveryFeeCop,
        paymentMethod: order.paymentMethod,
        customerName: order.customerName,
        dropoffAddress: order.dropoffAddress,
        ...courierFields,
        events,
      };
      return { kind: "ok", order: courierView };
    }

    const adminResult = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role
       FROM admin_profiles
       WHERE "userId" = $1 AND role IN ('SUPERADMIN', 'OPERATIONS')`,
      [userId],
    );
    if (adminResult.rows[0] !== undefined) {
      const events = await this.listEvents(id);
      const adminView: AdminOrderView = {
        id: order.id,
        referenceCode: order.referenceCode,
        status: order.status,
        foodAmountCop: order.foodAmountCop,
        deliveryFeeCop: order.deliveryFeeCop,
        deliveryFeeSetAt: isoOrNull(order.deliveryFeeSetAt),
        deliveryFeeSetById: order.deliveryFeeSetById,
        minimumDeliveryFeeCop: order.minimumDeliveryFeeCop,
        paymentMethod: order.paymentMethod,
        customerName: order.customerName,
        customerPhone: order.customerPhoneE164,
        dropoffAddress: order.dropoffAddress,
        assignedCourierId: order.assignedCourierId,
        cancelReasonCode: mapPublicCancelReasonCode(order.cancelReason),
        events,
      };
      return { kind: "ok", order: adminView };
    }

    return { kind: "missing" };
  }

  async findAdminOrderView(
    id: string,
  ): Promise<{ kind: "ok"; order: AdminOrderView } | { kind: "missing" }> {
    let orderResult;
    try {
      orderResult = await this.database.pool.query<{
        id: string;
        referenceCode: string;
        status: string;
        foodAmountCop: number;
        deliveryFeeCop: number;
        paymentMethod: string | null;
        customerName: string | null;
        customerPhoneE164: string | null;
        dropoffAddress: string | null;
        assignedCourierId: string | null;
        deliveryFeeSetById: string | null;
        deliveryFeeSetAt: Date | string | null;
        minimumDeliveryFeeCop: number | null;
        cancelReason?: string | null;
      }>(
        `SELECT o.id, o."referenceCode", o.status::text AS status,
                o."foodAmountCop", o."deliveryFeeCop", o."paymentMethod"::text AS "paymentMethod",
                o."customerName", o."customerPhoneE164", o."dropoffAddress", o."assignedCourierId",
                o."deliveryFeeSetById", o."deliveryFeeSetAt",
                (SELECT q."deliveryFeeCop" FROM tariff_quotes q WHERE q."orderId" = o.id) AS "minimumDeliveryFeeCop",
                o."cancelReason"
         FROM orders o
         WHERE o.id = $1`,
        [id],
      );
    } catch (error) {
      if (pgCode(error) === "22P02") {
        return { kind: "missing" };
      }
      throw error;
    }

    const order = orderResult.rows[0];
    if (order === undefined) {
      return { kind: "missing" };
    }
    const events = await this.listEvents(id);
    return {
      kind: "ok",
      order: {
        id: order.id,
        referenceCode: order.referenceCode,
        status: order.status,
        foodAmountCop: order.foodAmountCop,
        deliveryFeeCop: order.deliveryFeeCop,
        deliveryFeeSetAt: isoOrNull(order.deliveryFeeSetAt),
        deliveryFeeSetById: order.deliveryFeeSetById,
        minimumDeliveryFeeCop: order.minimumDeliveryFeeCop,
        paymentMethod: order.paymentMethod,
        customerName: order.customerName,
        customerPhone: order.customerPhoneE164,
        dropoffAddress: order.dropoffAddress,
        assignedCourierId: order.assignedCourierId,
        cancelReasonCode: mapPublicCancelReasonCode(order.cancelReason),
        events,
      },
    };
  }

  async listEvents(orderId: string): Promise<OrderEventItem[]> {
    const result = await this.database.pool.query<{
      id: string;
      fromStatus: string;
      toStatus: string;
      actorKind: string;
      createdAt: Date | string;
    }>(
      `SELECT id, "fromStatus"::text AS "fromStatus", "toStatus"::text AS "toStatus",
              "actorKind"::text AS "actorKind", "createdAt"
       FROM order_events
       WHERE "orderId" = $1
       ORDER BY "createdAt" ASC, id ASC`,
      [orderId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      actorKind: row.actorKind,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    }));
  }

  async listMine(
    userId: string,
  ): Promise<{ role: "RESTAURANT" | "COURIER"; orders: MyOrderSummary[] } | "forbidden"> {
    const memberCheck = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM restaurant_memberships WHERE "userId" = $1 AND status = 'ACTIVE' LIMIT 1`,
      [userId],
    );
    if (memberCheck.rows.length > 0) {
      const result = await this.database.pool.query<{
        id: string;
        referenceCode: string;
        status: string;
        dispatchMode?: string | null;
        branchName: string;
        courierFirstName?: string | null;
        courierLastName?: string | null;
        courierVehicleType?: string | null;
        foodAmountCop: number;
        deliveryFeeCop: number;
        paymentMethod: string | null;
        customerName: string | null;
        dropoffAddress: string | null;
        pickupPinCiphertext: string | null;
        cancelReason?: string | null;
        searchWave?: number | null;
        nextWaveAt?: Date | string | null;
        seekingExpiresAt?: Date | string | null;
        offerRadiusMeters?: number | null;
        radiusGrowthMeters?: number | null;
        maxRadiusMeters?: number | null;
        waveIntervalSeconds?: number | null;
        seekingTtlSeconds?: number | null;
        offersPending?: number | string | null;
        createdAt: Date | string;
      }>(
        `SELECT DISTINCT ON (o."createdAt", o.id)
           o.id,
           o."referenceCode",
           o.status::text AS status,
           o."dispatchMode"::text AS "dispatchMode",
           b.name AS "branchName",
           c."firstName" AS "courierFirstName", c."lastName" AS "courierLastName",
           v.type::text AS "courierVehicleType",
           o."foodAmountCop",
           o."deliveryFeeCop",
           o."paymentMethod"::text AS "paymentMethod",
           o."customerName",
           o."dropoffAddress",
           o."pickupPinCiphertext",
           o."cancelReason",
           o."searchWave",
           o."nextWaveAt",
           o."seekingExpiresAt",
           p."offerRadiusMeters",
           p."radiusGrowthMeters",
           p."maxRadiusMeters",
           p."waveIntervalSeconds",
           p."seekingTtlSeconds",
           (SELECT count(*)::int FROM dispatch_offers d
            WHERE d."orderId" = o.id AND d.status = 'PENDING' AND d."expiresAt" > now()) AS "offersPending",
           o."createdAt"
         FROM orders o
         JOIN branches b ON b.id = o."branchId"
         JOIN restaurant_memberships m ON m."restaurantId" = o."restaurantId"
         LEFT JOIN couriers c ON c.id = o."assignedCourierId"
         LEFT JOIN vehicles v ON v."courierId" = c.id
         LEFT JOIN operations_policies p ON p.id = o."operationsPolicyId"
         WHERE m."userId" = $1 AND m.status = 'ACTIVE'
         ORDER BY o."createdAt" DESC, o.id DESC
         LIMIT 30`,
        [userId],
      );
      return {
        role: "RESTAURANT",
        orders: result.rows.map((row) => {
          const pickupPin =
            RESTAURANT_PICKUP_PIN_STATUSES.has(row.status) && row.pickupPinCiphertext !== null
              ? decryptPin(row.pickupPinCiphertext, row.id, "PICKUP", this.pinEnv.appEncryptionKey)
              : undefined;
          const search =
            row.status === "SEEKING_COURIER"
              ? buildOrderSearchStatus({
                  dispatchMode: row.dispatchMode,
                  searchWave: row.searchWave,
                  nextWaveAt: row.nextWaveAt,
                  seekingExpiresAt: row.seekingExpiresAt,
                  offerRadiusMeters: row.offerRadiusMeters,
                  radiusGrowthMeters: row.radiusGrowthMeters,
                  maxRadiusMeters: row.maxRadiusMeters,
                  waveIntervalSeconds: row.waveIntervalSeconds,
                  seekingTtlSeconds: row.seekingTtlSeconds,
                  offersPending: row.offersPending,
                })
              : undefined;
          return {
            id: row.id,
            referenceCode: row.referenceCode,
            status: row.status,
            branchName: row.branchName,
            foodAmountCop: row.foodAmountCop,
            deliveryFeeCop: row.deliveryFeeCop,
            paymentMethod: row.paymentMethod,
            customerName: row.customerName,
            dropoffAddress: row.dropoffAddress,
            ...(pickupPin !== undefined ? { pickupPin } : {}),
            cancelReasonCode: mapPublicCancelReasonCode(row.cancelReason),
            courier: this.restaurantCourier(row),
            ...(search !== undefined ? { search } : {}),
            createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
          };
        }),
      };
    }

    const courierCheck = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM couriers WHERE "userId" = $1 LIMIT 1`,
      [userId],
    );
    const courierId = courierCheck.rows[0]?.id;
    if (courierId !== undefined) {
      const result = await this.database.pool.query<{
        id: string;
        referenceCode: string;
        status: string;
        restaurantName?: string | null;
        branchName: string;
        pickupAddress?: string | null;
        restaurantPhone?: string | null;
        deliveryFeeCop: number;
        paymentMethod: string | null;
        customerName: string | null;
        customerPhoneE164?: string | null;
        dropoffAddress: string | null;
        pickupLongitude?: number | null;
        pickupLatitude?: number | null;
        dropoffLongitude?: number | null;
        dropoffLatitude?: number | null;
        createdAt: Date | string;
      }>(
        `SELECT
           o.id,
           o."referenceCode",
           o.status::text AS status,
           r."tradeName" AS "restaurantName",
           b.name AS "branchName",
           b."addressLine" AS "pickupAddress",
           r."phoneE164" AS "restaurantPhone",
           o."deliveryFeeCop",
           o."paymentMethod"::text AS "paymentMethod",
           o."customerName",
           o."customerPhoneE164",
           o."dropoffAddress",
           ST_X(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLongitude",
           ST_Y(COALESCE(o."pickupLocation", b.location)::geometry)::float8 AS "pickupLatitude",
           ST_X(o."dropoffLocation"::geometry)::float8 AS "dropoffLongitude",
           ST_Y(o."dropoffLocation"::geometry)::float8 AS "dropoffLatitude",
           o."createdAt"
         FROM orders o
         JOIN branches b ON b.id = o."branchId"
         JOIN restaurants r ON r.id = o."restaurantId"
         WHERE o."assignedCourierId" = $1
         ORDER BY o."createdAt" DESC, o.id DESC
         LIMIT 20`,
        [courierId],
      );
      return {
        role: "COURIER",
        orders: result.rows.map((row) => ({
          id: row.id,
          referenceCode: row.referenceCode,
          status: row.status,
          branchName: row.branchName,
          deliveryFeeCop: row.deliveryFeeCop,
          paymentMethod: row.paymentMethod,
          customerName: row.customerName,
          dropoffAddress: row.dropoffAddress,
          ...buildCourierDeliveryFields(row),
          createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
        })),
      };
    }

    return "forbidden";
  }
}

function referenceCode(): string {
  return randomBytes(9)
    .toString("base64url")
    .replaceAll(/[^A-Za-z0-9]/g, "X")
    .slice(0, 12)
    .toUpperCase();
}

function pgCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

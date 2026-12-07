import { Injectable } from "@nestjs/common";
import { redactDiff } from "../audit/redact-diff.js";
import { Database } from "../database.js";
import {
  COURIER_SUSPENDED_CANCEL_REASON,
  COURIER_UNAVAILABLE_REASON_CODE,
} from "../orders/cancel-reason.js";

export { COURIER_SUSPENDED_CANCEL_REASON };

export type LegalVersionCounts = {
  draft: number;
  published: number;
  effective: number;
  scheduled: number;
  retired: number;
};

export type AdminSystemStatus = {
  checkedAt: string;
  api: "reachable";
  legalStore:
    { status: "reachable"; counts: LegalVersionCounts } | { status: "unavailable"; counts: null };
};

export type AdminStats = {
  ordersByStatus: Record<string, number>;
  eligibleCouriers: number;
  medianAcceptSeconds: number | null;
  openIncidents: number;
};

@Injectable()
export class AdminRepository {
  constructor(private readonly database: Database) {}

  async setCourierSuspension(input: {
    courierId: string;
    userId: string;
    suspend: boolean;
    reason: string;
  }): Promise<{ id: string; status: string } | "missing" | "forbidden" | "conflict"> {
    if (!(await this.isOpsOrSuperadmin(input.userId))) {
      return "forbidden";
    }
    const target = input.suspend ? "SUSPENDED" : "APPROVED";
    const action = input.suspend ? "courier.suspended" : "courier.reinstated";

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      // Orden único de cerrojos (ORDEN 076): couriers -> courier_availabilities -> orders -> dispatch_offers
      const curQ = await client.query<{ status: string; userId?: string }>(
        `SELECT status::text AS status, "userId" FROM couriers WHERE id = $1 FOR UPDATE`,
        [input.courierId],
      );
      const cur = curQ.rows[0];
      if (cur === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }
      if (!input.suspend && cur.status !== "SUSPENDED") {
        await client.query("ROLLBACK");
        return "conflict";
      }

      await client.query(
        `UPDATE couriers SET status = $2::"CourierStatus", "updatedAt" = now() WHERE id = $1`,
        [input.courierId, target],
      );
      let offersCancelled = 0;
      let ordersCancelled = 0;
      let notificationsQueued = 0;
      if (input.suspend) {
        await client.query(
          `UPDATE courier_availabilities SET state = 'OFFLINE', "updatedAt" = now()
           WHERE "courierId" = $1`,
          [input.courierId],
        );

        // D01c: cancelar pedidos asignados aún no recogidos (ACCEPTED, ARRIVING_PICKUP, AT_PICKUP).
        // Los pedidos ya PICKED_UP o posteriores no se tocan para que el domiciliario los termine.
        const prePickupOrders = await client.query<{
          id: string;
          status: string;
          restaurantId?: string;
        }>(
          `SELECT id, status::text AS status, "restaurantId"
           FROM orders
           WHERE "assignedCourierId" = $1
             AND status IN ('ACCEPTED', 'ARRIVING_PICKUP', 'AT_PICKUP')
           ORDER BY id ASC
           FOR UPDATE`,
          [input.courierId],
        );

        for (const order of prePickupOrders.rows) {
          await client.query(
            `UPDATE orders
             SET status = 'CANCELLED_ADMIN'::"OrderStatus",
                 "nextWaveAt" = NULL,
                 "pickupPinCiphertext" = NULL,
                 "deliveryPinCiphertext" = NULL,
                 "cancelledAt" = now(),
                 "cancelReason" = $2,
                 "updatedAt" = now()
             WHERE id = $1`,
            [order.id, COURIER_SUSPENDED_CANCEL_REASON],
          );

          const closedOffers = await client.query(
            `UPDATE dispatch_offers
             SET status = 'CANCELLED', "respondedAt" = now()
             WHERE "orderId" = $1 AND status IN ('ACCEPTED', 'PENDING')`,
            [order.id],
          );
          offersCancelled += closedOffers.rowCount ?? 0;

          await client.query(
            `INSERT INTO order_events (
               id, "orderId", "fromStatus", "toStatus", "actorKind", "actorId", reason, "createdAt"
             ) VALUES (
               gen_random_uuid(), $1, $2::"OrderStatus", 'CANCELLED_ADMIN', 'ADMIN', $3, $4, now()
             )`,
            [order.id, order.status, input.userId, COURIER_SUSPENDED_CANCEL_REASON],
          );

          const orderDiff = redactDiff({
            from: order.status,
            to: "CANCELLED_ADMIN",
            reason: COURIER_SUSPENDED_CANCEL_REASON,
            courierId: input.courierId,
            adminReason: input.reason,
          });
          await client.query(
            `INSERT INTO audit_logs
              (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
             VALUES (gen_random_uuid(), $1, 'ADMIN', 'order.cancelled', 'order', $2, $3, $4::jsonb, now())`,
            [input.userId, order.id, COURIER_SUSPENDED_CANCEL_REASON, JSON.stringify(orderDiff)],
          );

          // ORDEN 076: aviso ORDER_CANCELLED en la misma transacción (sin datos del domiciliario, cliente ni PIN).
          const notificationPayload = JSON.stringify({
            orderId: order.id,
            status: "CANCELLED_ADMIN",
            reason: COURIER_UNAVAILABLE_REASON_CODE,
          });
          const recipientIds = new Set<string>();
          if (order.restaurantId !== undefined) {
            const members = await client.query<{ userId: string }>(
              `SELECT DISTINCT "userId"
               FROM restaurant_memberships
               WHERE "restaurantId" = $1 AND status = 'ACTIVE'
               ORDER BY "userId" ASC`,
              [order.restaurantId],
            );
            for (const member of members.rows) {
              recipientIds.add(member.userId);
            }
          }
          if (cur.userId !== undefined) {
            recipientIds.add(cur.userId);
          }
          for (const recipientUserId of recipientIds) {
            await client.query(
              `INSERT INTO notification_outbox (
                 id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
               ) VALUES (
                 gen_random_uuid(), $1, 'ORDER_CANCELLED', $2::jsonb, 'PENDING', 0, now(), now()
               )`,
              [recipientUserId, notificationPayload],
            );
            notificationsQueued += 1;
          }

          ordersCancelled += 1;
        }

        const cancelledOffers = await client.query(
          `UPDATE dispatch_offers
           SET status = 'CANCELLED', "respondedAt" = now()
           WHERE "courierId" = $1 AND status = 'PENDING'`,
          [input.courierId],
        );
        offersCancelled += cancelledOffers.rowCount ?? 0;
      }

      const diff = redactDiff(
        input.suspend
          ? {
              from: cur.status,
              to: target,
              reason: input.reason,
              offersCancelled,
              ordersCancelled,
              notificationsQueued,
            }
          : { from: cur.status, to: target, reason: input.reason },
      );
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'ADMIN', $2, 'courier', $3, $4, $5::jsonb, now())`,
        [input.userId, action, input.courierId, input.reason, JSON.stringify(diff)],
      );

      await client.query("COMMIT");
      return { id: input.courierId, status: target };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async setRestaurantSuspension(input: {
    restaurantId: string;
    userId: string;
    suspend: boolean;
    reason: string;
  }): Promise<{ id: string; status: string } | "missing" | "forbidden" | "conflict"> {
    if (!(await this.isOpsOrSuperadmin(input.userId))) {
      return "forbidden";
    }
    const target = input.suspend ? "SUSPENDED" : "ACTIVE";
    const action = input.suspend ? "restaurant.suspended" : "restaurant.reinstated";

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const curQ = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM restaurants WHERE id = $1 FOR UPDATE`,
        [input.restaurantId],
      );
      const cur = curQ.rows[0];
      if (cur === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }
      if (!input.suspend && cur.status !== "SUSPENDED") {
        await client.query("ROLLBACK");
        return "conflict";
      }

      await client.query(
        `UPDATE restaurants SET status = $2::"RestaurantStatus", "updatedAt" = now() WHERE id = $1`,
        [input.restaurantId, target],
      );

      const diff = redactDiff({ from: cur.status, to: target, reason: input.reason });
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'ADMIN', $2, 'restaurant', $3, $4, $5::jsonb, now())`,
        [input.userId, action, input.restaurantId, input.reason, JSON.stringify(diff)],
      );

      await client.query("COMMIT");
      return { id: input.restaurantId, status: target };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getSystemStatus(): Promise<AdminSystemStatus> {
    let legalStore: AdminSystemStatus["legalStore"] = { status: "unavailable", counts: null };
    try {
      const query = {
        text:
          "SELECT count(*) FILTER (WHERE status = 'DRAFT')::int AS draft, " +
          "count(*) FILTER (WHERE status = 'PUBLISHED')::int AS published, " +
          "count(*) FILTER (WHERE status = 'PUBLISHED' AND \"effectiveFrom\" <= now())::int AS effective, " +
          "count(*) FILTER (WHERE status = 'PUBLISHED' AND \"effectiveFrom\" > now())::int AS scheduled, " +
          "count(*) FILTER (WHERE status = 'RETIRED')::int AS retired FROM legal_documents",
        query_timeout: 3000,
      };
      const result = await this.database.pool.query<LegalVersionCounts>(query);
      const row = result.rows[0];
      if (row) {
        legalStore = {
          status: "reachable",
          counts: {
            draft: row.draft,
            published: row.published,
            effective: row.effective,
            scheduled: row.scheduled,
            retired: row.retired,
          },
        };
      }
    } catch {
      // No consultar ni revelar infraestructura, credenciales ni detalles del error.
    }
    return { checkedAt: new Date().toISOString(), api: "reachable", legalStore };
  }

  async getStats(input: {
    userId: string;
    from: Date;
    to: Date;
  }): Promise<AdminStats | "forbidden"> {
    if (!(await this.isOpsOrSuperadmin(input.userId))) {
      return "forbidden";
    }

    const statusRows = await this.database.pool.query<{ status: string; total: number }>(
      `SELECT status::text AS status, COUNT(*)::int AS total
       FROM orders
       WHERE "createdAt" >= $1 AND "createdAt" <= $2
       GROUP BY status`,
      [input.from, input.to],
    );
    const ordersByStatus: Record<string, number> = {};
    for (const row of statusRows.rows) {
      ordersByStatus[row.status] = row.total;
    }

    const couriersRow = await this.database.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM couriers c
       JOIN courier_availabilities a ON a."courierId" = c.id
       WHERE c.status = 'APPROVED' AND a.state = 'AVAILABLE'`,
    );

    const medianRow = await this.database.pool.query<{ medianSeconds: number | null }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM ("acceptedAt" - "createdAt"))
       )::float8 AS "medianSeconds"
       FROM orders
       WHERE "acceptedAt" IS NOT NULL AND "createdAt" >= $1 AND "createdAt" <= $2`,
      [input.from, input.to],
    );

    const incidentsRow = await this.database.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM incidents
       WHERE status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING')`,
    );

    return {
      ordersByStatus,
      eligibleCouriers: couriersRow.rows[0]?.total ?? 0,
      medianAcceptSeconds: medianRow.rows[0]?.medianSeconds ?? null,
      openIncidents: incidentsRow.rows[0]?.total ?? 0,
    };
  }

  private async isOpsOrSuperadmin(userId: string): Promise<boolean> {
    const res = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM admin_profiles WHERE "userId" = $1`,
      [userId],
    );
    const role = res.rows[0]?.role;
    return role === "SUPERADMIN" || role === "OPERATIONS";
  }
}

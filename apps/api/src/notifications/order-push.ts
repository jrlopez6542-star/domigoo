import type { PoolClient } from "pg";

export type OrderPushEvent =
  "ORDER_ASSIGNED" | "ORDER_STATUS" | "ORDER_PICKED_UP" | "ORDER_DELIVERED";

/**
 * Enqueue in the same transaction as the state transition. Never infer a guest customer
 * identity from the order's phone/name. Those orders use the existing tracking link.
 */
export async function enqueueOrderPush(
  client: PoolClient,
  orderId: string,
  template: OrderPushEvent,
  includeAssignedCourier: boolean,
): Promise<void> {
  await client.query(
    `WITH recipients AS (
      SELECT o."createdById" AS "userId"
      FROM orders o
      JOIN restaurant_memberships m ON m."restaurantId" = o."restaurantId"
        AND m."userId" = o."createdById" AND m.status = 'ACTIVE'
      WHERE o.id = $1::uuid
      UNION
      SELECT c."userId" FROM orders o
      JOIN couriers c ON o."assignedCourierId" = c.id
      WHERE o.id = $1::uuid AND $3::boolean
    )
    INSERT INTO notification_outbox
      (id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt")
    SELECT gen_random_uuid(), "userId", $2, jsonb_build_object('orderId', $1::uuid),
      'PENDING', 0, now(), now() FROM recipients`,
    [orderId, template, includeAssignedCourier],
  );
}

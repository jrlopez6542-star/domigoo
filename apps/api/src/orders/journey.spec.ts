import { defaultPinEnv } from "../config/env.js";
import { Database } from "../database.js";
import { JourneyRepository } from "./journey.repository.js";
import { OrderRepository } from "./order.repository.js";
import { hashPin } from "./pin-crypto.js";

describe("JourneyRepository y proyecciones de OrderRepository (M24)", () => {
  it("transiciona de ACCEPTED a ARRIVING_PICKUP y registra order_events y audit_logs", async () => {
    const executedSql: string[] = [];
    const client = {
      query: (sql: string) => {
        executedSql.push(sql);
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes("FROM orders")) {
          return Promise.resolve({
            rows: [
              {
                id: "ord-1",
                status: "ACCEPTED",
                assignedCourierId: "cour-1",
              },
            ],
          });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ id: "cour-1" }] });
        }
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
      release: () => {},
    };
    const db = {
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database;

    const repo = new JourneyRepository(db);
    const res = await repo.transitionByCourier({
      orderId: "ord-1",
      userId: "user-1",
      targetStatus: "ARRIVING_PICKUP",
    });

    expect(res).toEqual({
      id: "ord-1",
      fromStatus: "ACCEPTED",
      toStatus: "ARRIVING_PICKUP",
      status: "ARRIVING_PICKUP",
    });
    expect(executedSql.some((s) => s.includes("INSERT INTO order_events"))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO audit_logs"))).toBe(true);
  });

  it("retorna forbidden cuando otro domiciliario intenta avanzar el pedido", async () => {
    const client = {
      query: (sql: string) => {
        if (sql.includes("FROM orders")) {
          return Promise.resolve({
            rows: [{ id: "ord-1", status: "ACCEPTED", assignedCourierId: "cour-1" }],
          });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ id: "cour-2" }] });
        }
        return Promise.resolve({ rows: [] });
      },
      release: () => {},
    };
    const db = {
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database;

    const repo = new JourneyRepository(db);
    const res = await repo.transitionByCourier({
      orderId: "ord-1",
      userId: "user-2",
      targetStatus: "ARRIVING_PICKUP",
    });

    expect(res).toBe("forbidden");
  });

  it("retorna invalid_transition cuando la máquina no permite el salto", async () => {
    const client = {
      query: (sql: string) => {
        if (sql.includes("FROM orders")) {
          return Promise.resolve({
            rows: [{ id: "ord-1", status: "ACCEPTED", assignedCourierId: "cour-1" }],
          });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ id: "cour-1" }] });
        }
        return Promise.resolve({ rows: [] });
      },
      release: () => {},
    };
    const db = {
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database;

    const repo = new JourneyRepository(db);
    const res = await repo.transitionByCourier({
      orderId: "ord-1",
      userId: "user-1",
      targetStatus: "AT_DROPOFF",
    });

    expect(res).toBe("invalid_transition");
  });

  it("oculta foodAmountCop e incluye customerPhone para el domiciliario asignado desde ACCEPTED", async () => {
    const db = {
      pool: {
        query: (sql: string) => {
          if (sql.includes("FROM orders")) {
            return Promise.resolve({
              rows: [
                {
                  id: "ord-1",
                  referenceCode: "REF123",
                  restaurantId: "rest-1",
                  status: "ACCEPTED",
                  foodAmountCop: 25000,
                  deliveryFeeCop: 6000,
                  paymentMethod: "CASH",
                  assignedCourierId: "cour-1",
                  customerName: "Ana",
                  customerPhoneE164: "+573001234567",
                  dropoffAddress: "Calle 10",
                },
              ],
            });
          }
          if (sql.includes("FROM restaurant_memberships")) {
            return Promise.resolve({ rows: [] });
          }
          if (sql.includes("FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-1" }] });
          }
          if (sql.includes("FROM order_events")) {
            return Promise.resolve({
              rows: [
                {
                  id: "ev-1",
                  fromStatus: "SEEKING_COURIER",
                  toStatus: "ACCEPTED",
                  actorKind: "COURIER",
                  createdAt: new Date("2026-11-12T12:00:00Z"),
                },
              ],
            });
          }
          return Promise.resolve({ rows: [] });
        },
      },
    } as unknown as Database;

    const repo = new OrderRepository(db);
    const view = await repo.findOrderView("ord-1", "user-courier-1");
    expect(view.kind).toBe("ok");
    if (view.kind === "ok") {
      expect("foodAmountCop" in view.order).toBe(false);
      expect(view.order.customerPhone).toBe("+573001234567");
      expect(view.order.deliveryFeeCop).toBe(6000);
      expect(view.order.events).toHaveLength(1);
    }
  });

  it("D01c: bloquea arrive-pickup, at-pickup y pickup-pin cuando el courier está SUSPENDED, pero permite at-dropoff y delivery-pin sin volver a AVAILABLE", async () => {
    const runSuspendedTransition = async (
      orderStatus: string,
      targetStatus: "ARRIVING_PICKUP" | "AT_PICKUP" | "AT_DROPOFF",
    ) => {
      const executedSql: string[] = [];
      const client = {
        query: (sql: string) => {
          executedSql.push(sql);
          if (sql.includes("FROM orders")) {
            return Promise.resolve({
              rows: [{ id: "ord-s1", status: orderStatus, assignedCourierId: "cour-s1" }],
            });
          }
          if (sql.includes("FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-s1", status: "SUSPENDED" }] });
          }
          return Promise.resolve({ rows: [], rowCount: 1 });
        },
        release: () => {},
      };
      const repo = new JourneyRepository({
        pool: { connect: () => Promise.resolve(client) },
      } as unknown as Database);
      const res = await repo.transitionByCourier({
        orderId: "ord-s1",
        userId: "user-s1",
        targetStatus,
      });
      return { res, executedSql };
    };

    const arrive = await runSuspendedTransition("ACCEPTED", "ARRIVING_PICKUP");
    expect(arrive.res).toBe("courier_suspended");
    expect(arrive.executedSql.some((s) => s.includes("UPDATE orders"))).toBe(false);

    const atPickup = await runSuspendedTransition("ARRIVING_PICKUP", "AT_PICKUP");
    expect(atPickup.res).toBe("courier_suspended");
    expect(atPickup.executedSql.some((s) => s.includes("UPDATE orders"))).toBe(false);

    const atDropoff = await runSuspendedTransition("PICKED_UP", "AT_DROPOFF");
    expect(atDropoff.res).toEqual({
      id: "ord-s1",
      fromStatus: "PICKED_UP",
      toStatus: "AT_DROPOFF",
      status: "AT_DROPOFF",
    });

    // verifyPinByCourier: PICKUP bloqueado para SUSPENDED
    const pickupClient = {
      query: (sql: string) => {
        if (sql.includes("FROM orders")) {
          return Promise.resolve({
            rows: [
              {
                id: "ord-s1",
                restaurantId: "rest-1",
                status: "AT_PICKUP",
                assignedCourierId: "cour-s1",
                operationsPolicyId: null,
                pickupPinHash: "hash",
                deliveryPinHash: null,
                pickupPinAttempts: 0,
                deliveryPinAttempts: 0,
              },
            ],
          });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ id: "cour-s1", status: "SUSPENDED" }] });
        }
        return Promise.resolve({ rows: [] });
      },
      release: () => {},
    };
    const pickupRepo = new JourneyRepository({
      pool: { connect: () => Promise.resolve(pickupClient) },
    } as unknown as Database);
    await expect(
      pickupRepo.verifyPinByCourier({
        orderId: "ord-s1",
        userId: "user-s1",
        kind: "PICKUP",
        pin: "123456",
      }),
    ).resolves.toEqual({ kind: "courier_suspended" });

    // verifyPinByCourier: DELIVERY permitido para SUSPENDED y NO reactiva courier_availabilities
    const deliverySqls: string[] = [];
    const deliveryHash = hashPin("654321", "ord-s2", "DELIVERY", defaultPinEnv().pinPepper);
    const deliveryClient = {
      query: (sql: string) => {
        deliverySqls.push(sql);
        if (sql.includes("FROM orders")) {
          return Promise.resolve({
            rows: [
              {
                id: "ord-s2",
                restaurantId: "rest-1",
                status: "AT_DROPOFF",
                assignedCourierId: "cour-s1",
                operationsPolicyId: null,
                pickupPinHash: null,
                deliveryPinHash: deliveryHash,
                pickupPinAttempts: 0,
                deliveryPinAttempts: 0,
              },
            ],
          });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ id: "cour-s1", status: "SUSPENDED" }] });
        }
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
      release: () => {},
    };
    const deliveryRepo = new JourneyRepository({
      pool: { connect: () => Promise.resolve(deliveryClient) },
    } as unknown as Database);
    const delivered = await deliveryRepo.verifyPinByCourier({
      orderId: "ord-s2",
      userId: "user-s1",
      kind: "DELIVERY",
      pin: "654321",
    });
    expect(delivered).toEqual({
      kind: "ok",
      id: "ord-s2",
      fromStatus: "AT_DROPOFF",
      toStatus: "DELIVERED",
      status: "DELIVERED",
    });
    expect(deliverySqls.some((s) => s.includes("UPDATE courier_availabilities"))).toBe(false);
  });
});

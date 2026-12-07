import { AdminRepository } from "../admin/admin.repository.js";
import type { Database } from "../database.js";
import { TrackingRepository } from "../tracking/tracking.repository.js";
import {
  COURIER_SUSPENDED_CANCEL_REASON,
  COURIER_UNAVAILABLE_REASON_CODE,
  mapPublicCancelReasonCode,
} from "./cancel-reason.js";
import { ExpirationRepository } from "./expiration.repository.js";
import { JourneyRepository } from "./journey.repository.js";
import { OffersRepository } from "./offers.repository.js";
import { OrderRepository } from "./order.repository.js";

describe("ORDEN 076 — D01c: avisos ORDER_CANCELLED, motivo seguro, cerrojos y carreras", () => {
  describe("mapPublicCancelReasonCode", () => {
    it("mapea courier_suspended a COURIER_UNAVAILABLE y cualquier otro motivo interno a null", () => {
      expect(mapPublicCancelReasonCode(COURIER_SUSPENDED_CANCEL_REASON)).toBe(
        COURIER_UNAVAILABLE_REASON_CODE,
      );
      expect(mapPublicCancelReasonCode("courier_cancelled_pre_pickup")).toBeNull();
      expect(mapPublicCancelReasonCode("admin_manual_override")).toBeNull();
      expect(mapPublicCancelReasonCode("")).toBeNull();
      expect(mapPublicCancelReasonCode(null)).toBeNull();
      expect(mapPublicCancelReasonCode(undefined)).toBeNull();
    });
  });

  describe("AdminRepository.setCourierSuspension — outbox ORDER_CANCELLED y deduplicación", () => {
    it("encola ORDER_CANCELLED para cada miembro ACTIVE del restaurante y el domiciliario suspendido, sin PII ni PIN ni motivo interno", async () => {
      const inserts: Array<{ userId: string; payload: Record<string, unknown> }> = [];
      const client = {
        query: (sql: string, params?: unknown[]) => {
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
            return Promise.resolve({ rows: [], rowCount: 0 });
          }
          if (sql.includes("FROM couriers WHERE id = $1 FOR UPDATE")) {
            return Promise.resolve({
              rows: [{ status: "APPROVED", userId: "user-shared" }],
              rowCount: 1,
            });
          }
          if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
            return Promise.resolve({
              rows: [
                { id: "ord-a", status: "ACCEPTED", restaurantId: "rest-1" },
                { id: "ord-b", status: "AT_PICKUP", restaurantId: "rest-2" },
              ],
              rowCount: 2,
            });
          }
          if (sql.includes("FROM restaurant_memberships")) {
            const restaurantId = params?.[0];
            if (restaurantId === "rest-1") {
              // Incluye al propio usuario para verificar deduplicación por pedido
              return Promise.resolve({
                rows: [{ userId: "user-owner-1" }, { userId: "user-shared" }],
                rowCount: 2,
              });
            }
            return Promise.resolve({
              rows: [{ userId: "user-owner-2" }, { userId: "user-op-2" }],
              rowCount: 2,
            });
          }
          if (sql.includes("INSERT INTO notification_outbox")) {
            inserts.push({
              userId: String(params?.[0]),
              payload: JSON.parse(String(params?.[1])) as Record<string, unknown>,
            });
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          return Promise.resolve({ rows: [], rowCount: 1 });
        },
        release: () => undefined,
      };
      const db = {
        pool: {
          connect: () => Promise.resolve(client),
          query: (sql: string) => {
            if (sql.includes("FROM admin_profiles")) {
              return Promise.resolve({ rows: [{ role: "OPERATIONS" }], rowCount: 1 });
            }
            return Promise.resolve({ rows: [], rowCount: 0 });
          },
        },
      } as unknown as Database;

      const repo = new AdminRepository(db);
      const res = await repo.setCourierSuspension({
        courierId: "cour-1",
        userId: "admin-1",
        suspend: true,
        reason: "Motivo interno confidencial: incumplimiento grave de Carlos",
      });

      expect(res).toEqual({ id: "cour-1", status: "SUSPENDED" });
      // ord-a: user-owner-1 + user-shared (deduplicado) = 2; ord-b: user-owner-2 + user-op-2 + user-shared = 3
      expect(inserts).toHaveLength(5);
      expect(inserts.map((i) => `${i.payload["orderId"] as string}:${i.userId}`)).toEqual([
        "ord-a:user-owner-1",
        "ord-a:user-shared",
        "ord-b:user-owner-2",
        "ord-b:user-op-2",
        "ord-b:user-shared",
      ]);

      for (const item of inserts) {
        expect(Object.keys(item.payload).sort()).toEqual(["orderId", "reason", "status"]);
        expect(item.payload["status"]).toBe("CANCELLED_ADMIN");
        expect(item.payload["reason"]).toBe("COURIER_UNAVAILABLE");
        const serialized = JSON.stringify(item.payload).toLowerCase();
        expect(serialized).not.toContain("suspend");
        expect(serialized).not.toContain("confidencial");
        expect(serialized).not.toContain("carlos");
        expect(serialized).not.toContain("pin");
      }
    });
  });

  describe("OrderRepository & TrackingRepository — cancelReasonCode seguro sin datos del domiciliario", () => {
    it("OrderRepository.findOrderView y listMine exponen cancelReasonCode=COURIER_UNAVAILABLE solo cuando cancelReason=courier_suspended", async () => {
      const makeDb = (cancelReason: string | null) =>
        ({
          pool: {
            query: (sql: string) => {
              if (sql.includes("FROM restaurant_memberships")) {
                return Promise.resolve({ rows: [{ restaurantId: "rest-1" }] });
              }
              if (sql.includes("FROM orders o") && sql.includes("WHERE o.id = $1")) {
                return Promise.resolve({
                  rows: [
                    {
                      id: "11111111-1111-4111-8111-111111111111",
                      referenceCode: "076CAN",
                      restaurantId: "rest-1",
                      branchId: "branch-1",
                      assignedCourierId: "cour-1",
                      status: "CANCELLED_ADMIN",
                      cancelReason,
                      foodAmountCop: 28000,
                      deliveryFeeCop: 6500,
                      minimumDeliveryFeeCop: 5500,
                      deliveryFeeSetAt: "2026-12-02T20:00:00.000Z",
                      paymentMethod: "CASH",
                      customerName: "Cliente Ficticio",
                      customerPhone: "+573007600001",
                      dropoffAddress: "Calle 76 # 4-10, Tocancipá",
                      dropoffLongitude: -73.91,
                      dropoffLatitude: 4.96,
                      branchName: "Principal",
                      restaurantName: "Arepas 076",
                      restaurantAddress: "Carrera 6 # 9-18",
                      restaurantPhone: "+573007600099",
                      pickupLongitude: -73.913,
                      pickupLatitude: 4.965,
                      pickupPinCiphertext: null,
                      deliveryPinCiphertext: null,
                      searchWave: 1,
                      nextWaveAt: null,
                      seekingExpiresAt: null,
                      offerRadiusMeters: null,
                      radiusGrowthMeters: null,
                      maxRadiusMeters: null,
                      waveIntervalSeconds: null,
                    },
                  ],
                });
              }
              if (sql.includes("FROM order_events")) {
                return Promise.resolve({ rows: [] });
              }
              if (sql.includes("FROM orders o") && sql.includes("JOIN branches b")) {
                return Promise.resolve({
                  rows: [
                    {
                      id: "11111111-1111-4111-8111-111111111111",
                      referenceCode: "076CAN",
                      status: "CANCELLED_ADMIN",
                      cancelReason,
                      branchName: "Principal",
                      foodAmountCop: 28000,
                      deliveryFeeCop: 6500,
                      paymentMethod: "CASH",
                      customerName: "Cliente Ficticio",
                      dropoffAddress: "Calle 76 # 4-10, Tocancipá",
                      pickupPinCiphertext: null,
                      createdAt: "2026-12-02T20:00:00.000Z",
                      searchWave: 1,
                      nextWaveAt: null,
                      seekingExpiresAt: null,
                      offerRadiusMeters: null,
                      radiusGrowthMeters: null,
                      maxRadiusMeters: null,
                      waveIntervalSeconds: null,
                    },
                  ],
                });
              }
              return Promise.resolve({ rows: [] });
            },
          },
        }) as unknown as Database;

      const repoUnavailable = new OrderRepository(makeDb("courier_suspended"));
      const viewUnavailable = await repoUnavailable.findOrderView(
        "11111111-1111-4111-8111-111111111111",
        "user-owner",
      );
      expect(viewUnavailable.kind).toBe("ok");
      if (viewUnavailable.kind === "ok") {
        expect("cancelReasonCode" in viewUnavailable.order).toBe(true);
        if ("cancelReasonCode" in viewUnavailable.order) {
          expect(viewUnavailable.order.cancelReasonCode).toBe("COURIER_UNAVAILABLE");
        }
        expect(JSON.stringify(viewUnavailable.order).toLowerCase()).not.toContain("suspend");
      }

      const mineUnavailable = await repoUnavailable.listMine("user-owner");
      expect(mineUnavailable).not.toBe("forbidden");
      if (mineUnavailable !== "forbidden") {
        expect(mineUnavailable.orders[0]?.["cancelReasonCode"]).toBe("COURIER_UNAVAILABLE");
        expect(JSON.stringify(mineUnavailable.orders[0]).toLowerCase()).not.toContain("suspend");
      }

      const repoOther = new OrderRepository(makeDb("admin_other_reason"));
      const viewOther = await repoOther.findOrderView(
        "11111111-1111-4111-8111-111111111111",
        "user-owner",
      );
      expect(viewOther.kind).toBe("ok");
      if (viewOther.kind === "ok") {
        expect("cancelReasonCode" in viewOther.order).toBe(true);
        if ("cancelReasonCode" in viewOther.order) {
          expect(viewOther.order.cancelReasonCode).toBeNull();
        }
      }
    });

    it("TrackingRepository.resolvePublic expone cancelReasonCode=COURIER_UNAVAILABLE y oculta courierFirstName", async () => {
      const makeTrackingDb = (cancelReason: string | null) =>
        ({
          pool: {
            query: (sql: string) => {
              if (sql.includes('WHERE "tokenHash" = $1')) {
                return Promise.resolve({
                  rows: [
                    {
                      id: "trk-1",
                      orderId: "ord-1",
                      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
                      revokedAt: null,
                    },
                  ],
                });
              }
              if (sql.includes("INSERT INTO tracking_accesses")) {
                return Promise.resolve({ rows: [], rowCount: 1 });
              }
              if (sql.includes("FROM orders o") && sql.includes("JOIN restaurants r")) {
                return Promise.resolve({
                  rows: [
                    {
                      id: "ord-1",
                      referenceCode: "076TRK",
                      status: cancelReason === "courier_suspended" ? "CANCELLED_ADMIN" : "ACCEPTED",
                      cancelReason,
                      restaurantName: "Arepas 076",
                      courierFirstName: "Carlos",
                      deliveryPinCiphertext: null,
                    },
                  ],
                });
              }
              if (sql.includes("FROM order_events")) {
                return Promise.resolve({ rows: [] });
              }
              return Promise.resolve({ rows: [] });
            },
          },
        }) as unknown as Database;

      const repoCancelled = new TrackingRepository(makeTrackingDb("courier_suspended"));
      const cancelled = await repoCancelled.resolvePublic("tok-076-cancelled", {});
      expect(cancelled).not.toBe("missing");
      if (cancelled !== "missing") {
        expect(cancelled.status).toBe("CANCELLED_ADMIN");
        expect(cancelled.cancelReasonCode).toBe("COURIER_UNAVAILABLE");
        expect(cancelled.courierFirstName).toBeNull();
        expect(JSON.stringify(cancelled).toLowerCase()).not.toContain("carlos");
        expect(JSON.stringify(cancelled).toLowerCase()).not.toContain("suspend");
      }

      const repoActive = new TrackingRepository(makeTrackingDb(null));
      const active = await repoActive.resolvePublic("tok-076-active", {});
      expect(active).not.toBe("missing");
      if (active !== "missing") {
        expect(active.cancelReasonCode).toBeNull();
        expect(active.courierFirstName).toBe("Carlos");
      }
    });
  });

  describe("Orden de cerrojos en JourneyRepository, OffersRepository y ExpirationRepository", () => {
    it("JourneyRepository.transitionByCourier y verifyPinByCourier bloquean couriers FOR SHARE antes de orders FOR UPDATE", async () => {
      const queries: string[] = [];
      const client = {
        query: (sql: string) => {
          queries.push(sql);
          if (sql.includes("FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-1", status: "SUSPENDED" }] });
          }
          if (sql.includes("FROM orders")) {
            return Promise.resolve({
              rows: [
                {
                  id: "ord-1",
                  restaurantId: "rest-1",
                  status: "AT_PICKUP",
                  assignedCourierId: "cour-1",
                  operationsPolicyId: null,
                  pickupPinHash: "hash",
                  deliveryPinHash: null,
                  pickupPinAttempts: 0,
                  deliveryPinAttempts: 0,
                },
              ],
            });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        },
        release: () => undefined,
      };
      const db = {
        pool: { connect: () => Promise.resolve(client) },
      } as unknown as Database;
      const repo = new JourneyRepository(db);

      const transition = await repo.transitionByCourier({
        orderId: "ord-1",
        userId: "user-cour-1",
        targetStatus: "AT_PICKUP",
      });
      expect(transition).toBe("courier_suspended");
      const firstCourierIdx = queries.findIndex(
        (q) => q.includes("FROM couriers") && q.includes("FOR SHARE"),
      );
      const firstOrderIdx = queries.findIndex(
        (q) => q.includes("FROM orders") && q.includes("FOR UPDATE"),
      );
      expect(firstCourierIdx).toBeGreaterThan(0);
      expect(firstOrderIdx).toBeGreaterThan(firstCourierIdx);

      queries.length = 0;
      const pinRes = await repo.verifyPinByCourier({
        orderId: "ord-1",
        userId: "user-cour-1",
        kind: "PICKUP",
        pin: "123456",
      });
      expect(pinRes).toEqual({ kind: "courier_suspended" });
      const pinCourierIdx = queries.findIndex(
        (q) => q.includes("FROM couriers") && q.includes("FOR SHARE"),
      );
      const pinOrderIdx = queries.findIndex(
        (q) => q.includes("FROM orders") && q.includes("FOR UPDATE"),
      );
      expect(pinCourierIdx).toBeGreaterThan(0);
      expect(pinOrderIdx).toBeGreaterThan(pinCourierIdx);
    });

    it("OffersRepository.accept adquiere FOR SHARE OF c FOR UPDATE OF a antes de bloquear orders o dispatch_offers", async () => {
      const queries: string[] = [];
      const client = {
        query: (sql: string) => {
          queries.push(sql);
          if (sql.includes("FROM couriers c")) {
            return Promise.resolve({
              rows: [
                {
                  courierId: "cour-1",
                  courierStatus: "SUSPENDED",
                  availabilityState: "OFFLINE",
                },
              ],
            });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        },
        release: () => undefined,
      };
      const db = {
        pool: { connect: () => Promise.resolve(client) },
      } as unknown as Database;
      const repo = new OffersRepository(db);

      const res = await repo.accept("offer-1", "user-cour-1", "idem-076-1", { ack: true });
      expect(res).toBe("conflict");
      const lockCourierSql = (queries.find((q) => q.includes("FROM couriers c")) ?? "").replace(
        /\s+/g,
        " ",
      );
      expect(lockCourierSql).toContain("FOR SHARE OF c FOR UPDATE OF a");
      expect(queries.some((q) => q.includes("FROM orders"))).toBe(false);
    });

    it("ExpirationRepository.advanceWaves omite candidatos bloqueados o suspendidos con FOR SHARE OF c, a SKIP LOCKED", async () => {
      const queries: string[] = [];
      const insertedOffersFor: string[] = [];
      const client = {
        query: (sql: string, params?: unknown[]) => {
          queries.push(sql);
          if (sql.includes("FROM orders o") && sql.includes("FOR UPDATE OF o SKIP LOCKED")) {
            return Promise.resolve({
              rows: [
                {
                  id: "ord-wave",
                  branchId: "branch-1",
                  searchWave: 1,
                  seekingExpiresAt: new Date("2026-12-02T20:15:00.000Z"),
                  offerRadiusMeters: 5000,
                  radiusGrowthMeters: 1500,
                  maxRadiusMeters: 12000,
                  waveIntervalSeconds: 180,
                  openOfferTtlSeconds: 180,
                  maxOffersPerWave: 5,
                  locationFreshnessSeconds: 300,
                },
              ],
            });
          }
          if (sql.includes("FROM dispatch_offers") && sql.includes("SELECT DISTINCT")) {
            return Promise.resolve({ rows: [] });
          }
          if (sql.includes("FOR SHARE OF c, a SKIP LOCKED")) {
            const courierId = params?.[0];
            if (courierId === "cour-locked") {
              return Promise.resolve({ rows: [] });
            }
            if (courierId === "cour-suspended") {
              return Promise.resolve({
                rows: [{ userId: "u-susp", status: "SUSPENDED", state: "OFFLINE" }],
              });
            }
            return Promise.resolve({
              rows: [{ userId: "u-ok", status: "APPROVED", state: "AVAILABLE" }],
            });
          }
          if (sql.includes("INSERT INTO dispatch_offers")) {
            insertedOffersFor.push(String(params?.[1]));
            return Promise.resolve({ rows: [{ id: "offer-new" }] });
          }
          return Promise.resolve({ rows: [], rowCount: 1 });
        },
        release: () => undefined,
      };
      const db = {
        pool: { connect: () => Promise.resolve(client) },
      } as unknown as Database;
      const geo = {
        listEligibleForPolicy: () => Promise.resolve(["cour-locked", "cour-suspended", "cour-ok"]),
      };

      const repo = new ExpirationRepository(db, geo as never);
      const result = await repo.advanceWaves(new Date("2026-12-02T20:03:00.000Z"));
      expect(result).toEqual({ advancedOrders: 1, createdOffers: 1 });
      expect(insertedOffersFor).toEqual(["cour-ok"]);
      expect(queries.some((q) => q.includes("FOR SHARE OF c, a SKIP LOCKED"))).toBe(true);
    });
  });
});

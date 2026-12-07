import { TEST_CONTACT_DECLARATION, TEST_CONTACT_NOTICE } from "../../test/reset-db.js";
import type { Database } from "../database.js";
import { GeoRepository } from "../geo/geo.repository.js";
import { SubscriptionRepository } from "../subscriptions/subscription.repository.js";
import { TariffRepository } from "../tariffs/tariff.repository.js";
import { ExpirationRepository } from "./expiration.repository.js";
import type { JourneyRepository } from "./journey.repository.js";
import { OrderClock } from "./order.clock.js";
import { OrderRepository } from "./order.repository.js";
import { OrdersController } from "./orders.controller.js";
import { PublishRepository } from "./publish.repository.js";
import {
  buildOrderSearchStatus,
  computeMaxWaves,
  computeNextWaveAt,
  computeWaveRadius,
} from "./wave-search.js";

describe("ORDEN 058 — cálculos de oleadas y contratos unitarios", () => {
  it("calcula radio por oleada con tope maxRadiusMeters y maxWaves coherente", () => {
    expect(computeMaxWaves(900, 180)).toBe(5);
    expect(computeMaxWaves(600, 180)).toBe(4);
    expect(computeMaxWaves(100, 180)).toBe(1);

    // Fábrica Tocancipá: base 5000, crecimiento 1500, tope 8000
    expect(computeWaveRadius(5000, 1500, 8000, 1)).toBe(5000);
    expect(computeWaveRadius(5000, 1500, 8000, 2)).toBe(6500);
    expect(computeWaveRadius(5000, 1500, 8000, 3)).toBe(8000);
    expect(computeWaveRadius(5000, 1500, 8000, 4)).toBe(8000);
    expect(computeWaveRadius(5000, 1500, 8000, 5)).toBe(8000);

    const t0 = new Date("2026-12-02T15:00:00.000Z");
    const expires = new Date("2026-12-02T15:15:00.000Z");
    expect(computeNextWaveAt(t0, expires, 180)?.toISOString()).toBe("2026-12-02T15:03:00.000Z");
    // En la oleada 5 (t = 12 min), +3 min = 15 min >= expires => null
    const t4 = new Date("2026-12-02T15:12:00.000Z");
    expect(computeNextWaveAt(t4, expires, 180)).toBeNull();
  });

  it("buildOrderSearchStatus produce valores numéricos limpios sin identidades", () => {
    const search = buildOrderSearchStatus({
      dispatchMode: "OPEN",
      searchWave: 2,
      nextWaveAt: new Date("2026-12-02T15:06:00.000Z"),
      seekingExpiresAt: new Date("2026-12-02T15:15:00.000Z"),
      offerRadiusMeters: 5000,
      radiusGrowthMeters: 1500,
      maxRadiusMeters: 8000,
      waveIntervalSeconds: 180,
      seekingTtlSeconds: 900,
      offersPending: "2",
    });
    expect(search).toEqual({
      wave: 2,
      maxWaves: 5,
      currentRadiusMeters: 6500,
      nextWaveAt: "2026-12-02T15:06:00.000Z",
      expiresAt: "2026-12-02T15:15:00.000Z",
      offersPending: 2,
    });
  });

  it("publishOpen sin candidatos hace COMMIT en SEEKING_COURIER con offers: [] y search wave=1", async () => {
    const clientQueries: string[] = [];
    const client = {
      query: (sql: string) => {
        if (sql.includes("WITH role_doc AS"))
          return Promise.resolve({ rows: [{ documentId: null, accepted: false }], rowCount: 1 });
        if (sql.includes("FROM legal_documents"))
          return Promise.resolve({ rows: [TEST_CONTACT_NOTICE], rowCount: 1 });

        clientQueries.push(sql);
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("FROM orders o") && sql.includes("FOR UPDATE OF o")) {
          return Promise.resolve({
            rows: [
              {
                restaurantId: "rest-1",
                branchId: "branch-1",
                deliveryFeeCop: 6000,
                paymentMethod: "CASH",
                longitude: -73.9132,
                latitude: 4.9655,
              },
            ],
            rowCount: 1,
          });
        }
        if (sql.includes("FROM restaurant_subscriptions")) {
          return Promise.resolve({ rows: [{ status: "TRIAL" }], rowCount: 1 });
        }
        if (sql.includes("FROM operations_policies") && sql.includes("offerRadiusMeters")) {
          return Promise.resolve({
            rows: [
              {
                id: "pol-1",
                radius: 5000,
                seeking: 900,
                openTtl: 180,
                waveCap: 5,
                waveInterval: 180,
                radiusGrowth: 1500,
                maxRadius: 8000,
              },
            ],
            rowCount: 1,
          });
        }
        if (sql.includes("FROM operations_policies") && sql.includes("locationFreshnessSeconds")) {
          return Promise.resolve({ rows: [{ seconds: 120 }], rowCount: 1 });
        }
        if (sql.includes("FROM tariff_versions")) {
          return Promise.resolve({ rows: [{ id: "tv-1" }], rowCount: 1 });
        }
        if (sql.includes("ST_Distance") && sql.includes("AS meters")) {
          return Promise.resolve({ rows: [{ meters: 900 }], rowCount: 1 });
        }
        if (sql.includes("FROM tariff_zones")) {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("FROM tariff_rules")) {
          return Promise.resolve({
            rows: [
              {
                baseFeeCop: 5500,
                perKmCop: 0,
                minimumFeeCop: 0,
                nightMultiplierBps: 10000,
                nightStartsMinute: 0,
                nightEndsMinute: 0,
              },
            ],
            rowCount: 1,
          });
        }
        if (sql.includes("FROM courier_availabilities")) {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("UPDATE orders SET") && sql.includes("RETURNING")) {
          return Promise.resolve({
            rows: [
              {
                seekingExpiresAt: new Date("2026-12-02T15:15:00.000Z"),
                nextWaveAt: new Date("2026-12-02T15:03:00.000Z"),
              },
            ],
            rowCount: 1,
          });
        }
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
      release: () => undefined,
    };
    const db = {
      pool: {
        connect: () => Promise.resolve(client),
        query: () => Promise.reject(new Error("no pool.query")),
      },
    } as unknown as Database;

    const publish = new PublishRepository(
      db,
      new TariffRepository(db),
      new GeoRepository(db),
      new SubscriptionRepository(db),
    );
    const result = await publish.publishOpen({
      orderId: "ord-open-0",
      userId: "user-owner",
      customerName: "Cliente",
      customerPhone: "+573001112233",
      dropoffAddress: "Calle 10 # 5-20",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-12-02T15:00:00.000Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
    });

    expect(result).toEqual({
      id: "ord-open-0",
      status: "SEEKING_COURIER",
      deliveryFeeCop: 6000,
      offers: [],
      search: {
        wave: 1,
        maxWaves: 5,
        currentRadiusMeters: 5000,
        nextWaveAt: "2026-12-02T15:03:00.000Z",
        expiresAt: "2026-12-02T15:15:00.000Z",
        offersPending: 0,
      },
    });
    expect(clientQueries[clientQueries.length - 1]).toBe("COMMIT");
    expect(clientQueries.some((q) => q.includes("INSERT INTO dispatch_offers"))).toBe(false);
  });

  it("OrdersController responde 422 con el mensaje de modo DIRECT cuando publishDirect devuelve ineligible", async () => {
    const controller = new OrdersController(
      {} as OrderRepository,
      {
        publishDirect: () => Promise.resolve("ineligible" as const),
      } as unknown as PublishRepository,
      {} as JourneyRepository,
    );

    await expect(
      controller.publish(
        "ord-direct",
        {
          mode: "DIRECT",
          courierId: "cour-1",
          customerName: "Cliente Prueba",
          customerPhone: "+573001112233",
          dropoffAddress: "Carrera 4 # 10-10",
          longitude: -73.9132,
          latitude: 4.9655,
          ...TEST_CONTACT_DECLARATION,
        },
        { auth: { userId: "owner-1" }, headers: {}, ip: "127.0.0.1" } as never,
      ),
    ).rejects.toMatchObject({
      status: 422,
      response: { message: "El domiciliario elegido no está disponible ahora" },
    });
  });

  it("OrderClock.runTick invoca expireStale y luego advanceWaves con la misma marca temporal", async () => {
    const calls: string[] = [];
    const exp = {
      expireStale: (at: Date) => {
        calls.push(`expire:${at.toISOString()}`);
        return Promise.resolve({ expiredOrders: 0, expiredOffers: 0 });
      },
      advanceWaves: (at: Date) => {
        calls.push(`waves:${at.toISOString()}`);
        return Promise.resolve({ advancedOrders: 0, createdOffers: 0 });
      },
    } as unknown as ExpirationRepository;

    const clock = new OrderClock(exp);
    const now = new Date("2026-12-02T15:03:00.000Z");
    await clock.runTick(now);

    expect(calls).toEqual(["expire:2026-12-02T15:03:00.000Z", "waves:2026-12-02T15:03:00.000Z"]);
  });

  it("findOrderView expone search solo al restaurante en SEEKING_COURIER y nunca al domiciliario", async () => {
    const makeDb = (status: string, isRestaurant: boolean) =>
      ({
        pool: {
          query: (sql: string) => {
            if (
              sql.includes("FROM orders o") &&
              (sql.includes("WHERE o.id = $1") || sql.includes("SELECT DISTINCT ON"))
            ) {
              return Promise.resolve({
                rows: [
                  {
                    id: "ord-1",
                    referenceCode: "REF123",
                    restaurantId: "rest-1",
                    status,
                    dispatchMode: "OPEN",
                    foodAmountCop: 25000,
                    deliveryFeeCop: 6000,
                    paymentMethod: "CASH",
                    assignedCourierId: "cour-1",
                    courierFirstName: "Ana María",
                    courierLastName: "Pérez",
                    courierVehicleType: "BICYCLE",
                    createdAt: new Date("2026-12-02T15:00:00.000Z"),
                    customerName: "Cliente",
                    customerPhoneE164: "+573001112233",
                    dropoffAddress: "Calle 8 # 3-20",
                    pickupPinCiphertext: null,
                    deliveryFeeSetById: "owner-1",
                    deliveryFeeSetAt: new Date("2026-12-02T15:00:00.000Z"),
                    minimumDeliveryFeeCop: 5500,
                    searchWave: 2,
                    nextWaveAt: new Date("2026-12-02T15:06:00.000Z"),
                    seekingExpiresAt: new Date("2026-12-02T15:15:00.000Z"),
                    offerRadiusMeters: 5000,
                    radiusGrowthMeters: 1500,
                    maxRadiusMeters: 8000,
                    waveIntervalSeconds: 180,
                    seekingTtlSeconds: 900,
                    offersPending: 1,
                    restaurantName: "Restaurante",
                    branchName: "Sede",
                    pickupAddress: "Calle 1 # 1-1",
                    restaurantPhone: "+573001110000",
                    pickupLongitude: -73.9132,
                    pickupLatitude: 4.9655,
                    dropoffLongitude: -73.92,
                    dropoffLatitude: 4.97,
                  },
                ],
                rowCount: 1,
              });
            }
            if (sql.includes("FROM restaurant_memberships")) {
              return Promise.resolve({
                rows: isRestaurant ? [{ id: "mem-1" }] : [],
                rowCount: isRestaurant ? 1 : 0,
              });
            }
            if (sql.includes("FROM couriers WHERE")) {
              return Promise.resolve({
                rows: isRestaurant ? [] : [{ id: "cour-1" }],
                rowCount: isRestaurant ? 0 : 1,
              });
            }
            if (sql.includes("FROM order_events")) {
              return Promise.resolve({ rows: [], rowCount: 0 });
            }
            return Promise.resolve({ rows: [], rowCount: 0 });
          },
        },
      }) as unknown as Database;

    const restSeeking = await new OrderRepository(makeDb("SEEKING_COURIER", true)).findOrderView(
      "ord-1",
      "owner-1",
    );
    expect(restSeeking.kind).toBe("ok");
    if (restSeeking.kind === "ok") {
      expect("search" in restSeeking.order).toBe(true);
      expect(restSeeking.order).toMatchObject({ courier: null });
      if ("search" in restSeeking.order) {
        expect(restSeeking.order.search).toEqual({
          wave: 2,
          maxWaves: 5,
          currentRadiusMeters: 6500,
          nextWaveAt: "2026-12-02T15:06:00.000Z",
          expiresAt: "2026-12-02T15:15:00.000Z",
          offersPending: 1,
        });
      }
    }

    const restAccepted = await new OrderRepository(makeDb("ACCEPTED", true)).findOrderView(
      "ord-1",
      "owner-1",
    );
    expect(restAccepted.kind).toBe("ok");
    if (restAccepted.kind === "ok") {
      expect("search" in restAccepted.order).toBe(false);
      expect("courier" in restAccepted.order && restAccepted.order.courier).toEqual({
        displayName: "Ana P.",
        vehicleType: "BICYCLE",
      });
    }

    const restaurantRepo = new OrderRepository(makeDb("ACCEPTED", true));
    const restaurantOrders = await restaurantRepo.listMine("owner-1");
    expect(restaurantOrders !== "forbidden" && restaurantOrders.orders[0]?.courier).toEqual({
      displayName: "Ana P.",
      vehicleType: "BICYCLE",
    });

    const courierView = await new OrderRepository(makeDb("ACCEPTED", false)).findOrderView(
      "ord-1",
      "user-cour-1",
    );
    expect(courierView.kind).toBe("ok");
    if (courierView.kind === "ok") {
      expect("search" in courierView.order).toBe(false);
      expect("courier" in courierView.order).toBe(false);
    }
  });
});

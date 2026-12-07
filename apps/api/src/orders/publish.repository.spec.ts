import { TEST_CONTACT_NOTICE } from "../../test/reset-db.js";
import type { Database } from "../database.js";
import { GeoRepository } from "../geo/geo.repository.js";
import { SubscriptionRepository } from "../subscriptions/subscription.repository.js";
import { TariffRepository } from "../tariffs/tariff.repository.js";
import { PublishRepository } from "./publish.repository.js";

function setupTransactionalPublish(
  agreedFeeCop = 5500,
  withNotice = true,
  roleTerms: { documentId: string; previouslyAccepted: boolean } | null = null,
) {
  const clientQueries: string[] = [];
  const clientParams: unknown[][] = [];
  const poolQueries: string[] = [];
  let released = false;

  const client = {
    query: (sql: string, params?: unknown[]) => {
      clientQueries.push(sql);
      clientParams.push(params ?? []);
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("FROM orders o") && sql.includes("FOR UPDATE OF o")) {
        return Promise.resolve({
          rows: [
            {
              restaurantId: "rest-1",
              branchId: "branch-1",
              deliveryFeeCop: agreedFeeCop,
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
            { id: "pol-1", radius: 3000, seeking: 600, directTtl: 120, openTtl: 120, waveCap: 4 },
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
        return Promise.resolve({ rows: [{ meters: 800 }], rowCount: 1 });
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
        return Promise.resolve({ rows: [{ id: "cour-1" }], rowCount: 1 });
      }
      if (sql.includes(`SELECT "userId" FROM couriers`)) {
        return Promise.resolve({ rows: [{ userId: "user-cour-1" }], rowCount: 1 });
      }
      if (sql.includes("WITH role_doc AS")) {
        return Promise.resolve({
          rows: [
            {
              documentId: roleTerms?.documentId ?? null,
              accepted:
                roleTerms !== null &&
                (roleTerms.previouslyAccepted || params?.[1] === roleTerms.documentId),
            },
          ],
        });
      }
      if (sql.includes("FROM legal_documents")) {
        return Promise.resolve({ rows: withNotice ? [TEST_CONTACT_NOTICE] : [] });
      }
      if (sql.includes("INSERT INTO dispatch_offers")) {
        return Promise.resolve({ rows: [{ id: "offer-1" }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
    release: () => {
      released = true;
    },
  };

  const db = {
    pool: {
      connect: () => Promise.resolve(client),
      query: (sql: string) => {
        poolQueries.push(sql);
        return Promise.reject(new Error(`pool.query no debe llamarse dentro de tx: ${sql}`));
      },
    },
  } as unknown as Database;

  const subscriptions = new SubscriptionRepository(db);
  const tariffs = new TariffRepository(db);
  const geo = new GeoRepository(db);
  const publish = new PublishRepository(db, tariffs, geo, subscriptions);

  return { publish, clientQueries, clientParams, poolQueries, getReleased: () => released };
}

describe("PublishRepository transacción sin segunda conexión de pool (ORDEN 016)", () => {
  it("publishDirect ejecuta canDispatch, quote e isEligible usando client sin llamar pool.query entre BEGIN y COMMIT", async () => {
    const { publish, clientQueries, poolQueries, getReleased } = setupTransactionalPublish();

    const result = await publish.publishDirect({
      orderId: "ord-1",
      userId: "user-owner-1",
      courierId: "cour-1",
      customerName: "Cliente Prueba",
      customerPhone: "+573001110160",
      dropoffAddress: "Carrera 5 # 12-30",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-11-24T15:00:00Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
    });

    expect(result).toEqual({
      id: "ord-1",
      status: "SEEKING_COURIER",
      deliveryFeeCop: 5500,
      offer: { id: "offer-1", status: "PENDING", wave: 1 },
    });
    expect(poolQueries).toEqual([]);
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[clientQueries.length - 1]).toBe("COMMIT");
    expect(clientQueries.some((q) => q.includes("FROM restaurant_subscriptions"))).toBe(true);
    expect(clientQueries.some((q) => q.includes("FROM tariff_versions"))).toBe(true);
    expect(clientQueries.some((q) => q.includes("FROM courier_availabilities"))).toBe(true);
    expect(getReleased()).toBe(true);
  });

  it("publishOpen ejecuta canDispatch, quote y listEligible usando client sin llamar pool.query entre BEGIN y COMMIT", async () => {
    const { publish, clientQueries, poolQueries, getReleased } = setupTransactionalPublish();

    const result = await publish.publishOpen({
      orderId: "ord-2",
      userId: "user-owner-1",
      customerName: "Cliente Prueba",
      customerPhone: "+573001110161",
      dropoffAddress: "Carrera 6 # 10-15",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-11-24T15:00:00Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
    });

    expect(result).toEqual({
      id: "ord-2",
      status: "SEEKING_COURIER",
      deliveryFeeCop: 5500,
      offers: [{ id: "offer-1", status: "PENDING", wave: 1 }],
      search: {
        wave: 1,
        maxWaves: 4,
        currentRadiusMeters: 3000,
        nextWaveAt: "2026-11-24T15:03:00.000Z",
        expiresAt: "2026-11-24T15:10:00.000Z",
        offersPending: 1,
      },
    });
    expect(poolQueries).toEqual([]);
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[clientQueries.length - 1]).toBe("COMMIT");
    expect(clientQueries.some((q) => q.includes("FROM restaurant_subscriptions"))).toBe(true);
    expect(clientQueries.some((q) => q.includes("FROM tariff_versions"))).toBe(true);
    expect(clientQueries.some((q) => q.includes("FROM courier_availabilities"))).toBe(true);
    expect(getReleased()).toBe(true);
  });

  it.each(["DIRECT", "OPEN"] as const)("revierte %s si no hay aviso vigente", async (mode) => {
    const { publish, clientQueries, getReleased } = setupTransactionalPublish(5500, false);
    const input = {
      userId: "owner-1",
      orderId: "order-1",
      customerName: "Sintético",
      customerPhone: "+573001110160",
      dropoffAddress: "Destino de prueba",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-11-24T15:00:00Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
    };
    await expect(
      mode === "DIRECT"
        ? publish.publishDirect({ ...input, courierId: "cour-1" })
        : publish.publishOpen(input),
    ).rejects.toMatchObject({ status: 422 });
    expect(clientQueries.at(-1)).toBe("ROLLBACK");
    expect(clientQueries).not.toContain("COMMIT");
    expect(
      clientQueries.some((q) => q.includes("INSERT INTO order_customer_data_declarations")),
    ).toBe(false);
    expect(getReleased()).toBe(true);
  });

  it.each([
    ["stale", false, "old-role-id", false],
    ["new explicit", false, "role-new", true],
    ["prior current", true, undefined, true],
  ] as const)("términos de restaurante %s", async (_name, previouslyAccepted, accepted, ok) => {
    const { publish, clientQueries, clientParams } = setupTransactionalPublish(5500, true, {
      documentId: "role-new",
      previouslyAccepted,
    });
    const result = publish.publishOpen({
      orderId: "order-1",
      userId: "signed-in-member",
      customerName: "Sintético",
      customerPhone: "+573001110160",
      dropoffAddress: "Prueba",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-11-24T15:00:00Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
      ...(accepted === undefined ? {} : { acceptedRestaurantTermsId: accepted }),
    });
    if (ok) await expect(result).resolves.toMatchObject({ status: "SEEKING_COURIER" });
    else
      await expect(result).rejects.toMatchObject({
        status: 422,
        response: {
          code: "RESTAURANT_TERMS_ACCEPTANCE_REQUIRED",
          currentLegalDocumentId: "role-new",
        },
      });
    const gate = clientQueries.findIndex((sql) => sql.includes("WITH role_doc AS"));
    expect(gate).toBeGreaterThan(1);
    expect(clientQueries[gate]).toContain("kind = 'TERMS_RESTAURANT'");
    expect(clientQueries[gate]).toContain('c."userId" = $1');
    expect(clientParams[gate]).toEqual(["signed-in-member", accepted ?? null, null, null]);
    expect(clientQueries.at(-1)).toBe(ok ? "COMMIT" : "ROLLBACK");
    if (!ok)
      expect(clientQueries.some((sql) => sql.includes("INSERT INTO dispatch_offers"))).toBe(false);
  });

  describe("ORDEN 040: la tarifa publicada es el mínimo y el valor acordado puede ser mayor", () => {
    const base = {
      userId: "user-owner-1",
      customerName: "Cliente Prueba",
      customerPhone: "+573001110162",
      dropoffAddress: "Carrera 7 # 10-15",
      longitude: -73.92,
      latitude: 4.97,
      at: new Date("2026-11-24T15:00:00Z"),
      customerDataDeclaration: { presentedNotice: TEST_CONTACT_NOTICE },
    };

    it("rechaza un valor acordado menor al mínimo sin crear oferta ni cotización (directo)", async () => {
      const { publish, clientQueries, getReleased } = setupTransactionalPublish(5000);
      const result = await publish.publishDirect({
        ...base,
        orderId: "ord-3",
        courierId: "cour-1",
      });
      expect(result).toEqual({ kind: "below_minimum", minimumFeeCop: 5500, agreedFeeCop: 5000 });
      expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
      expect(clientQueries.some((q) => q.includes("INSERT INTO dispatch_offers"))).toBe(false);
      expect(clientQueries.some((q) => q.includes("INSERT INTO tariff_quotes"))).toBe(false);
      expect(getReleased()).toBe(true);
    });

    it("rechaza un valor acordado menor al mínimo en la ola abierta", async () => {
      const { publish, clientQueries } = setupTransactionalPublish(5499);
      const result = await publish.publishOpen({ ...base, orderId: "ord-4" });
      expect(result).toEqual({ kind: "below_minimum", minimumFeeCop: 5500, agreedFeeCop: 5499 });
      expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
      expect(clientQueries.some((q) => q.includes("INSERT INTO dispatch_offers"))).toBe(false);
    });

    it("acepta un valor acordado mayor al mínimo, conserva el mínimo en la cotización y notifica el valor acordado", async () => {
      const { publish, clientQueries, clientParams } = setupTransactionalPublish(7000);
      const result = await publish.publishDirect({
        ...base,
        orderId: "ord-5",
        courierId: "cour-1",
      });
      expect(result).toEqual({
        id: "ord-5",
        status: "SEEKING_COURIER",
        deliveryFeeCop: 7000,
        offer: { id: "offer-1", status: "PENDING", wave: 1 },
      });
      expect(clientQueries[clientQueries.length - 1]).toBe("COMMIT");
      const quoteIndex = clientQueries.findIndex((q) => q.includes("INSERT INTO tariff_quotes"));
      expect(clientParams[quoteIndex]?.[4]).toBe(5500);
      const breakdown = JSON.parse(String(clientParams[quoteIndex]?.[5])) as Record<string, number>;
      expect(breakdown["minimumFeeCop"]).toBe(5500);
      expect(breakdown["agreedFeeCop"]).toBe(7000);
      const outboxIndex = clientQueries.findIndex((q) =>
        q.includes("INSERT INTO notification_outbox"),
      );
      const payload = JSON.parse(String(clientParams[outboxIndex]?.[1])) as Record<string, unknown>;
      expect(payload["deliveryFeeCop"]).toBe(7000);
    });

    it("acepta un valor acordado igual al mínimo en la ola abierta", async () => {
      const { publish } = setupTransactionalPublish(5500);
      const result = await publish.publishOpen({ ...base, orderId: "ord-6" });
      expect(result).toMatchObject({ id: "ord-6", deliveryFeeCop: 5500 });
    });
  });
});

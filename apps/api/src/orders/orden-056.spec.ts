import { NotFoundException } from "@nestjs/common";
import type { Database } from "../database.js";
import type { JourneyRepository } from "./journey.repository.js";
import { OffersRepository } from "./offers.repository.js";
import { OrderRepository } from "./order.repository.js";
import { OrdersController } from "./orders.controller.js";
import type { PublishRepository } from "./publish.repository.js";

function makeOrderRow(status: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    referenceCode: "DMG056TEST",
    restaurantId: "22222222-2222-4222-8222-222222222222",
    status,
    foodAmountCop: 32000,
    deliveryFeeCop: 6500,
    paymentMethod: "CASH",
    assignedCourierId: "cour-assigned",
    customerName: "Cliente Ficticio",
    customerPhoneE164: "+573101112233",
    dropoffAddress: "Vereda Canavita Km 2",
    pickupPinCiphertext: null,
    deliveryFeeSetById: "user-owner",
    deliveryFeeSetAt: new Date("2026-12-02T14:00:00.000Z"),
    minimumDeliveryFeeCop: 5000,
    restaurantName: "Asadero Tocancipá",
    branchName: "Sede Principal",
    pickupAddress: "Cra 4 # 10-20, Tocancipá",
    restaurantPhone: "+573009998877",
    pickupLongitude: -73.9132,
    pickupLatitude: 4.9655,
    dropoffLongitude: -73.9185,
    dropoffLatitude: 4.9712,
    createdAt: new Date("2026-12-02T14:00:00.000Z"),
    ...overrides,
  };
}

function makeMockDbForOrder(
  row: ReturnType<typeof makeOrderRow>,
  viewer: "assigned" | "other" | "restaurant",
) {
  const db = {
    pool: {
      query: (sql: string) => {
        if (sql.includes("FROM orders o") && sql.includes("WHERE o.id = $1")) {
          return Promise.resolve({ rows: [row] });
        }
        if (sql.includes("FROM orders o") && sql.includes('WHERE o."assignedCourierId" = $1')) {
          return Promise.resolve({ rows: viewer === "assigned" ? [row] : [] });
        }
        if (sql.includes("FROM orders o") && sql.includes("JOIN restaurant_memberships m")) {
          return Promise.resolve({ rows: viewer === "restaurant" ? [row] : [] });
        }
        if (sql.includes("FROM restaurant_memberships")) {
          return Promise.resolve({ rows: viewer === "restaurant" ? [{ id: "mem-1" }] : [] });
        }
        if (sql.includes("FROM couriers")) {
          if (viewer === "assigned") {
            return Promise.resolve({ rows: [{ id: "cour-assigned" }] });
          }
          if (viewer === "other") {
            return Promise.resolve({ rows: [{ id: "cour-other" }] });
          }
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes("FROM admin_profiles")) {
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes("FROM order_events")) {
          return Promise.resolve({ rows: [] });
        }
        return Promise.resolve({ rows: [] });
      },
    },
  } as unknown as Database;
  return db;
}

describe("ORDEN 056 — Vista ampliada del domiciliario asignado y reglas de exposición (unit)", () => {
  it.each(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"])(
    "en estado %s el domiciliario asignado recibe recogida, teléfonos y coordenadas en GET orders/:id y orders/mine (sin foodAmountCop)",
    async (status) => {
      const repo = new OrderRepository(makeMockDbForOrder(makeOrderRow(status), "assigned"));

      const detail = await repo.findOrderView(
        "11111111-1111-4111-8111-111111111111",
        "user-cour-1",
      );
      expect(detail.kind).toBe("ok");
      if (detail.kind === "ok") {
        expect(detail.order).toMatchObject({
          restaurantName: "Asadero Tocancipá",
          branchName: "Sede Principal",
          pickupAddress: "Cra 4 # 10-20, Tocancipá",
          restaurantPhone: "+573009998877",
          pickupLongitude: -73.9132,
          pickupLatitude: 4.9655,
          customerPhone: "+573101112233",
          dropoffAddress: "Vereda Canavita Km 2",
          dropoffLongitude: -73.9185,
          dropoffLatitude: 4.9712,
        });
        expect("foodAmountCop" in detail.order).toBe(false);
      }

      const mine = await repo.listMine("user-cour-1");
      expect(mine).not.toBe("forbidden");
      if (mine !== "forbidden") {
        expect(mine.role).toBe("COURIER");
        expect(mine.orders[0]).toMatchObject({
          restaurantName: "Asadero Tocancipá",
          branchName: "Sede Principal",
          pickupAddress: "Cra 4 # 10-20, Tocancipá",
          restaurantPhone: "+573009998877",
          pickupLongitude: -73.9132,
          pickupLatitude: 4.9655,
          customerPhone: "+573101112233",
          dropoffLongitude: -73.9185,
          dropoffLatitude: 4.9712,
        });
        expect("foodAmountCop" in (mine.orders[0] ?? {})).toBe(false);
      }
    },
  );

  it.each(["PICKED_UP", "AT_DROPOFF"])(
    "en estado %s se ocultan restaurantPhone y coordenadas de recogida, pero siguen customerPhone y coordenadas de entrega",
    async (status) => {
      const repo = new OrderRepository(makeMockDbForOrder(makeOrderRow(status), "assigned"));

      const detail = await repo.findOrderView(
        "11111111-1111-4111-8111-111111111111",
        "user-cour-1",
      );
      expect(detail.kind).toBe("ok");
      if (detail.kind === "ok") {
        expect(detail.order).toMatchObject({
          restaurantName: "Asadero Tocancipá",
          branchName: "Sede Principal",
          pickupAddress: "Cra 4 # 10-20, Tocancipá",
          customerPhone: "+573101112233",
          dropoffLongitude: -73.9185,
          dropoffLatitude: 4.9712,
        });
        expect("restaurantPhone" in detail.order).toBe(false);
        expect("pickupLongitude" in detail.order).toBe(false);
        expect("pickupLatitude" in detail.order).toBe(false);
      }

      const mine = await repo.listMine("user-cour-1");
      expect(mine).not.toBe("forbidden");
      if (mine !== "forbidden") {
        const summary = mine.orders[0];
        expect(summary?.customerPhone).toBe("+573101112233");
        expect(summary?.dropoffLongitude).toBe(-73.9185);
        expect(summary?.dropoffLatitude).toBe(4.9712);
        expect(summary && "restaurantPhone" in summary).toBe(false);
        expect(summary && "pickupLongitude" in summary).toBe(false);
        expect(summary && "pickupLatitude" in summary).toBe(false);
      }
    },
  );

  it.each([
    "DELIVERED",
    "EXPIRED",
    "CANCELLED_RESTAURANT",
    "CANCELLED_COURIER",
    "CANCELLED_ADMIN",
    "FAILED",
  ])(
    "en estado terminal %s no expone ningún teléfono ni coordenada al domiciliario",
    async (status) => {
      const repo = new OrderRepository(makeMockDbForOrder(makeOrderRow(status), "assigned"));

      const detail = await repo.findOrderView(
        "11111111-1111-4111-8111-111111111111",
        "user-cour-1",
      );
      expect(detail.kind).toBe("ok");
      if (detail.kind === "ok") {
        for (const forbiddenKey of [
          "restaurantPhone",
          "customerPhone",
          "pickupLongitude",
          "pickupLatitude",
          "dropoffLongitude",
          "dropoffLatitude",
        ]) {
          expect(forbiddenKey in detail.order).toBe(false);
        }
      }

      const mine = await repo.listMine("user-cour-1");
      expect(mine).not.toBe("forbidden");
      if (mine !== "forbidden") {
        const summary = mine.orders[0] ?? {};
        for (const forbiddenKey of [
          "restaurantPhone",
          "customerPhone",
          "pickupLongitude",
          "pickupLatitude",
          "dropoffLongitude",
          "dropoffLatitude",
        ]) {
          expect(forbiddenKey in summary).toBe(false);
        }
      }
    },
  );

  it("otro domiciliario no asignado recibe 404 (NotFoundException) en GET orders/:id", async () => {
    const repo = new OrderRepository(makeMockDbForOrder(makeOrderRow("ACCEPTED"), "other"));
    const controller = new OrdersController(repo, {} as PublishRepository, {} as JourneyRepository);

    await expect(
      controller.getOne("11111111-1111-4111-8111-111111111111", {
        auth: { userId: "user-cour-2", sessionId: "s-2", mustChangePassword: false },
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("regresión: la vista del restaurante solo añade la proyección mínima del domiciliario", async () => {
    const repo = new OrderRepository(makeMockDbForOrder(makeOrderRow("ACCEPTED"), "restaurant"));

    const detail = await repo.findOrderView("11111111-1111-4111-8111-111111111111", "user-owner");
    expect(detail.kind).toBe("ok");
    if (detail.kind === "ok") {
      expect(detail.order).toMatchObject({ courier: null });
      expect(Object.keys(detail.order).sort()).toEqual(
        [
          "cancelReasonCode",
          "courier",
          "customerName",
          "customerPhone",
          "deliveryFeeCop",
          "deliveryFeeSetAt",
          "dropoffAddress",
          "events",
          "foodAmountCop",
          "id",
          "minimumDeliveryFeeCop",
          "paymentMethod",
          "referenceCode",
          "status",
        ].sort(),
      );
    }

    const mine = await repo.listMine("user-owner");
    expect(mine).not.toBe("forbidden");
    if (mine !== "forbidden") {
      expect(mine.role).toBe("RESTAURANT");
      expect(mine.orders[0]?.courier).toBeNull();
      expect(Object.keys(mine.orders[0] ?? {}).sort()).toEqual(
        [
          "branchName",
          "cancelReasonCode",
          "createdAt",
          "courier",
          "customerName",
          "deliveryFeeCop",
          "dropoffAddress",
          "foodAmountCop",
          "id",
          "paymentMethod",
          "referenceCode",
          "status",
        ].sort(),
      );
    }
  });

  it("regresión: GET offers/available sigue sin exponer teléfonos ni coordenadas exactas antes de aceptar", async () => {
    const executedSql: string[] = [];
    const db = {
      pool: {
        query: (sql: string) => {
          executedSql.push(sql);
          if (sql.includes("FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-1" }] });
          }
          if (sql.includes("FROM dispatch_offers")) {
            return Promise.resolve({
              rows: [
                {
                  offerId: "off-1",
                  orderId: "ord-1",
                  referenceCode: "DMG056",
                  restaurantName: "Asadero Tocancipá",
                  branchName: "Sede Principal",
                  pickupAddress: "Cra 4 # 10-20",
                  dropoffAddress: "Vereda Canavita Km 2",
                  deliveryFeeCop: 6500,
                  expiresAt: new Date("2026-12-02T15:00:00.000Z"),
                },
              ],
            });
          }
          return Promise.resolve({ rows: [] });
        },
      },
    } as unknown as Database;

    const offersRepo = new OffersRepository(db);
    const offers = await offersRepo.listAvailableForUser("user-cour-1");
    expect(offers).not.toBe("forbidden");
    if (offers !== "forbidden") {
      expect(offers).toHaveLength(1);
      const item = offers[0] ?? {};
      for (const secretKey of [
        "restaurantPhone",
        "customerPhone",
        "pickupLongitude",
        "pickupLatitude",
        "dropoffLongitude",
        "dropoffLatitude",
      ]) {
        expect(secretKey in item).toBe(false);
      }
    }
    const offersSql = executedSql.find((s) => s.includes("FROM dispatch_offers")) ?? "";
    expect(offersSql).not.toMatch(
      /phoneE164|customerPhone|ST_X|ST_Y|dropoffLocation|pickupLocation/,
    );
  });
});

import type { Database } from "../database.js";
import { AdminRepository } from "./admin.repository.js";

type RecordedQuery = {
  sql: string;
  params: unknown[] | undefined;
};

function setupAdminRepo(options?: {
  courierStatus?: string;
  cancelledOffersRowCount?: number;
  closedOrderOffersRowCount?: number;
  prePickupOrders?: Array<{ id: string; status: string }>;
  failAuditInsert?: boolean;
  failOrderEventInsert?: boolean;
}) {
  const clientQueries: RecordedQuery[] = [];
  let released = false;

  const client = {
    query: (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("FROM couriers WHERE id = $1 FOR UPDATE")) {
        return Promise.resolve({
          rows: [{ status: options?.courierStatus ?? "APPROVED" }],
          rowCount: 1,
        });
      }
      if (sql.includes("FROM orders") && sql.includes("FOR UPDATE")) {
        const rows = options?.prePickupOrders ?? [];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      if (sql.includes("UPDATE dispatch_offers") && sql.includes(`WHERE "courierId" = $1`)) {
        return Promise.resolve({
          rows: [],
          rowCount: options?.cancelledOffersRowCount ?? 0,
        });
      }
      if (sql.includes("UPDATE dispatch_offers") && sql.includes(`WHERE "orderId" = $1`)) {
        return Promise.resolve({
          rows: [],
          rowCount: options?.closedOrderOffersRowCount ?? 1,
        });
      }
      if (sql.includes("INSERT INTO order_events") && options?.failOrderEventInsert === true) {
        return Promise.reject(new Error("fallo simulado al escribir order_events"));
      }
      if (sql.includes("INSERT INTO audit_logs") && options?.failAuditInsert === true) {
        return Promise.reject(new Error("fallo simulado al escribir audit_logs"));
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
        if (sql.includes("FROM admin_profiles")) {
          return Promise.resolve({ rows: [{ role: "OPERATIONS" }], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    },
  } as unknown as Database;

  return {
    repo: new AdminRepository(db),
    clientQueries,
    isReleased: () => released,
  };
}

describe("AdminRepository.setCourierSuspension (ORDEN 017 + ORDEN 030 D01c)", () => {
  it("cancela ofertas PENDING y pedidos pre-recogida (ACCEPTED/ARRIVING_PICKUP/AT_PICKUP) en la misma transacción con order_events y audit_logs", async () => {
    const { repo, clientQueries, isReleased } = setupAdminRepo({
      courierStatus: "APPROVED",
      cancelledOffersRowCount: 2,
      closedOrderOffersRowCount: 1,
      prePickupOrders: [{ id: "ord-1", status: "ACCEPTED" }],
    });

    const result = await repo.setCourierSuspension({
      courierId: "cour-1",
      userId: "admin-1",
      suspend: true,
      reason: "Incumplimiento operativo",
    });

    expect(result).toEqual({ id: "cour-1", status: "SUSPENDED" });
    const sqls = clientQueries.map((q) => q.sql);
    const beginIdx = sqls.indexOf("BEGIN");
    const updateCouriersIdx = sqls.findIndex((q) => q.includes("UPDATE couriers"));
    const updateAvailIdx = sqls.findIndex((q) => q.includes("UPDATE courier_availabilities"));
    const updateOffersIdx = sqls.findIndex(
      (q) => q.includes("UPDATE dispatch_offers") && q.includes(`WHERE "courierId" = $1`),
    );
    const selectOrdersIdx = sqls.findIndex(
      (q) => q.includes("FROM orders") && q.includes("FOR UPDATE"),
    );
    const updateOrderIdx = sqls.findIndex((q) => q.includes("UPDATE orders"));
    const insertEventIdx = sqls.findIndex((q) => q.includes("INSERT INTO order_events"));
    const orderAuditIdx = sqls.findIndex(
      (q) => q.includes("INSERT INTO audit_logs") && q.includes("'order.cancelled'"),
    );
    const courierAuditIdx = sqls.findIndex(
      (q) => q.includes("INSERT INTO audit_logs") && q.includes("'courier'"),
    );
    const commitIdx = sqls.indexOf("COMMIT");

    expect(beginIdx).toBe(0);
    expect(updateCouriersIdx).toBeGreaterThan(beginIdx);
    expect(updateAvailIdx).toBeGreaterThan(updateCouriersIdx);
    expect(updateOffersIdx).toBeGreaterThan(updateCouriersIdx);
    expect(selectOrdersIdx).toBeGreaterThan(updateOffersIdx);
    expect(updateOrderIdx).toBeGreaterThan(selectOrdersIdx);
    expect(insertEventIdx).toBeGreaterThan(updateOrderIdx);
    expect(orderAuditIdx).toBeGreaterThan(insertEventIdx);
    expect(courierAuditIdx).toBeGreaterThan(orderAuditIdx);
    expect(commitIdx).toBeGreaterThan(courierAuditIdx);
    expect(sqls).not.toContain("ROLLBACK");

    // Solo selecciona estados previos a la recogida (no PICKED_UP ni AT_DROPOFF)
    const selectOrdersSql = clientQueries[selectOrdersIdx]?.sql ?? "";
    expect(selectOrdersSql).toContain("status IN ('ACCEPTED', 'ARRIVING_PICKUP', 'AT_PICKUP')");
    expect(selectOrdersSql).not.toContain("PICKED_UP");

    const offerQuery = clientQueries[updateOffersIdx];
    expect(offerQuery?.sql).toContain("SET status = 'CANCELLED'");
    expect(offerQuery?.sql).toContain(`"respondedAt" = now()`);
    expect(offerQuery?.sql).toContain(`WHERE "courierId" = $1 AND status = 'PENDING'`);
    expect(offerQuery?.params).toEqual(["cour-1"]);

    const updateOrderQuery = clientQueries[updateOrderIdx];
    expect(updateOrderQuery?.sql).toContain(`status = 'CANCELLED_ADMIN'::"OrderStatus"`);
    expect(updateOrderQuery?.sql).toContain('"pickupPinCiphertext" = NULL');
    expect(updateOrderQuery?.sql).toContain('"deliveryPinCiphertext" = NULL');
    expect(updateOrderQuery?.params).toEqual(["ord-1", "courier_suspended"]);

    const auditQuery = clientQueries[courierAuditIdx];
    const rawDiff = auditQuery?.params?.[4];
    expect(typeof rawDiff).toBe("string");
    expect(JSON.parse(rawDiff as string)).toEqual({
      from: "APPROVED",
      to: "SUSPENDED",
      reason: "Incumplimiento operativo",
      offersCancelled: 3,
      ordersCancelled: 1,
    });
    expect(isReleased()).toBe(true);
  });

  it("hace ROLLBACK y libera la conexión si falla el INSERT en audit_logs o en order_events", async () => {
    const { repo, clientQueries, isReleased } = setupAdminRepo({
      courierStatus: "APPROVED",
      cancelledOffersRowCount: 1,
      failAuditInsert: true,
    });

    await expect(
      repo.setCourierSuspension({
        courierId: "cour-1",
        userId: "admin-1",
        suspend: true,
        reason: "Fallo auditoría",
      }),
    ).rejects.toThrow("fallo simulado al escribir audit_logs");

    const sqls = clientQueries.map((q) => q.sql);
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls.some((q) => q.includes("UPDATE dispatch_offers"))).toBe(true);
    expect(sqls[sqls.length - 1]).toBe("ROLLBACK");
    expect(sqls).not.toContain("COMMIT");
    expect(isReleased()).toBe(true);

    const atomicRun = setupAdminRepo({
      courierStatus: "APPROVED",
      prePickupOrders: [{ id: "ord-atomic", status: "AT_PICKUP" }],
      failOrderEventInsert: true,
    });
    await expect(
      atomicRun.repo.setCourierSuspension({
        courierId: "cour-1",
        userId: "admin-1",
        suspend: true,
        reason: "Fallo evento pedido",
      }),
    ).rejects.toThrow("fallo simulado al escribir order_events");
    const atomicSqls = atomicRun.clientQueries.map((q) => q.sql);
    expect(atomicSqls[0]).toBe("BEGIN");
    expect(atomicSqls[atomicSqls.length - 1]).toBe("ROLLBACK");
    expect(atomicSqls).not.toContain("COMMIT");
    expect(atomicRun.isReleased()).toBe(true);
  });

  it("reinstate (suspend=false) no reactiva ni modifica dispatch_offers ni courier_availabilities", async () => {
    const { repo, clientQueries, isReleased } = setupAdminRepo({
      courierStatus: "SUSPENDED",
    });

    const result = await repo.setCourierSuspension({
      courierId: "cour-1",
      userId: "admin-1",
      suspend: false,
      reason: "Rehabilitado tras revisión",
    });

    expect(result).toEqual({ id: "cour-1", status: "APPROVED" });
    const sqls = clientQueries.map((q) => q.sql);
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls[sqls.length - 1]).toBe("COMMIT");
    expect(sqls.some((q) => q.includes("dispatch_offers"))).toBe(false);
    expect(sqls.some((q) => q.includes("courier_availabilities"))).toBe(false);
    expect(sqls.some((q) => q.includes("UPDATE orders"))).toBe(false);

    const auditQuery = clientQueries.find((q) => q.sql.includes("INSERT INTO audit_logs"));
    const rawDiff = auditQuery?.params?.[4];
    expect(typeof rawDiff).toBe("string");
    expect(JSON.parse(rawDiff as string)).toEqual({
      from: "SUSPENDED",
      to: "APPROVED",
      reason: "Rehabilitado tras revisión",
    });
    expect(isReleased()).toBe(true);
  });
});

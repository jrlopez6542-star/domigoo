import type { Database } from "../database.js";
import {
  GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION,
  GEOLOCATION_REVOKED_IN_SERVICE_REASON,
  OPERATIONS_GEO_REVOKED_TEMPLATE,
  PrivacyRepository,
} from "./privacy.repository.js";

type CapturedQuery = { sql: string; params: unknown[] };

function createMockTransactionalDb(handlers: {
  purpose?: string;
  courierId?: string | null;
  availabilityState?: string | null;
  activeOrders?: Array<{ id: string; referenceCode: string; status: string }>;
  opsAdmins?: Array<{ userId: string }>;
}): {
  database: Database;
  queries: CapturedQuery[];
  committed: () => boolean;
  released: () => boolean;
} {
  const queries: CapturedQuery[] = [];
  let isCommitted = false;
  let isReleased = false;

  const client = {
    query: (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql === "COMMIT") {
        isCommitted = true;
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("UPDATE consent_records") && sql.includes("RETURNING id, purpose")) {
        return Promise.resolve({
          rows:
            handlers.purpose === undefined
              ? []
              : [{ id: String(params[0]), purpose: handlers.purpose }],
          rowCount: handlers.purpose === undefined ? 0 : 1,
        });
      }
      if (sql.includes("FROM couriers WHERE") && sql.includes("FOR UPDATE")) {
        return Promise.resolve({
          rows:
            handlers.courierId === null || handlers.courierId === undefined
              ? []
              : [{ id: handlers.courierId }],
          rowCount: handlers.courierId ? 1 : 0,
        });
      }
      if (sql.includes("FROM courier_availabilities") && sql.includes("FOR UPDATE")) {
        return Promise.resolve({
          rows:
            handlers.availabilityState === null || handlers.availabilityState === undefined
              ? []
              : [{ state: handlers.availabilityState }],
          rowCount: handlers.availabilityState ? 1 : 0,
        });
      }
      if (sql.includes("FROM orders") && sql.includes('"assignedCourierId"')) {
        const rows = handlers.activeOrders ?? [];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      if (sql.includes("FROM admin_profiles") && sql.includes("OPERATIONS")) {
        const rows = handlers.opsAdmins ?? [];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
    release: () => {
      isReleased = true;
    },
  };

  const database = {
    pool: {
      connect: () => Promise.resolve(client),
      query: () => Promise.resolve({ rows: [], rowCount: 0 }),
    },
  } as unknown as Database;

  return {
    database,
    queries,
    committed: () => isCommitted,
    released: () => isReleased,
  };
}

describe("ORDEN G1V1 (G1-a): revocación de geolocalización en servicio", () => {
  it("revoca en servicio: limpia ubicación, pasa a OFFLINE, cancela ofertas pendientes, NO cancela pedido y avisa a operaciones sin PII", async () => {
    const mock = createMockTransactionalDb({
      purpose: "GEOLOCATION",
      courierId: "courier-1",
      availabilityState: "ON_SERVICE",
      activeOrders: [{ id: "order-1", referenceCode: "DG-G1-001", status: "PICKED_UP" }],
      opsAdmins: [{ userId: "ops-1" }, { userId: "super-1" }],
    });
    const repo = new PrivacyRepository(mock.database);

    const revoked = await repo.revoke("consent-1", "courier-user-1");

    expect(revoked).toBe(true);
    expect(mock.committed()).toBe(true);
    expect(mock.released()).toBe(true);

    // No modifica ni cancela el pedido en curso
    expect(mock.queries.some((q) => q.sql.includes("UPDATE orders"))).toBe(false);

    // Cancela ofertas pendientes del domiciliario
    expect(
      mock.queries.some(
        (q) =>
          q.sql.includes("UPDATE dispatch_offers") &&
          q.sql.includes("SET status = 'CANCELLED'") &&
          q.params[0] === "courier-1",
      ),
    ).toBe(true);

    // Pasa disponibilidad a OFFLINE y limpia location / consentId / recordedAt / accuracyM
    const availUpdate = mock.queries.find((q) => q.sql.includes("UPDATE courier_availabilities"));
    expect(availUpdate).toBeDefined();
    expect(availUpdate?.sql).toContain("state = 'OFFLINE'");
    expect(availUpdate?.sql).toContain("location = NULL");
    expect(availUpdate?.sql).toContain('"consentId" = NULL');

    // Registra auditoría de aviso a operaciones
    const auditInsert = mock.queries.find((q) => q.sql.includes("INSERT INTO audit_logs"));
    expect(auditInsert).toBeDefined();
    expect(auditInsert?.params).toContain(GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION);
    expect(auditInsert?.params).toContain(GEOLOCATION_REVOKED_IN_SERVICE_REASON);
    expect(auditInsert?.params).toContain("order-1");

    // Encola notificación en notification_outbox para OPERATIONS y SUPERADMIN sin PII
    const outboxInserts = mock.queries.filter((q) =>
      q.sql.includes("INSERT INTO notification_outbox"),
    );
    expect(outboxInserts).toHaveLength(2);
    expect(outboxInserts.map((q) => q.params[0])).toEqual(["ops-1", "super-1"]);
    for (const insert of outboxInserts) {
      expect(insert.params[1]).toBe(OPERATIONS_GEO_REVOKED_TEMPLATE);
      const payload = JSON.parse(String(insert.params[2])) as Record<string, unknown>;
      expect(payload).toEqual({
        courierId: "courier-1",
        orderId: "order-1",
        referenceCode: "DG-G1-001",
        orderStatus: "PICKED_UP",
        reason: GEOLOCATION_REVOKED_IN_SERVICE_REASON,
      });
      expect(payload["customerPhone"]).toBeUndefined();
      expect(payload["customerName"]).toBeUndefined();
    }
  });

  it("revoca sin servicio activo: pasa a OFFLINE, limpia ubicación y NO genera aviso a operaciones", async () => {
    const mock = createMockTransactionalDb({
      purpose: "GEOLOCATION",
      courierId: "courier-2",
      availabilityState: "AVAILABLE",
      activeOrders: [],
      opsAdmins: [{ userId: "ops-1" }],
    });
    const repo = new PrivacyRepository(mock.database);

    const revoked = await repo.revoke("consent-2", "courier-user-2");

    expect(revoked).toBe(true);
    expect(mock.committed()).toBe(true);
    expect(mock.queries.some((q) => q.sql.includes("UPDATE courier_availabilities"))).toBe(true);
    expect(mock.queries.some((q) => q.sql.includes("INSERT INTO audit_logs"))).toBe(false);
    expect(mock.queries.some((q) => q.sql.includes("INSERT INTO notification_outbox"))).toBe(false);
  });

  it("revocar un consentimiento distinto de GEOLOCATION no toca disponibilidad ni notifica a operaciones", async () => {
    const mock = createMockTransactionalDb({
      purpose: "MARKETING",
      courierId: "courier-3",
      availabilityState: "ON_SERVICE",
      activeOrders: [{ id: "order-3", referenceCode: "DG-G1-003", status: "ACCEPTED" }],
      opsAdmins: [{ userId: "ops-1" }],
    });
    const repo = new PrivacyRepository(mock.database);

    const revoked = await repo.revoke("consent-3", "courier-user-3");

    expect(revoked).toBe(true);
    expect(mock.queries.some((q) => q.sql.includes("UPDATE courier_availabilities"))).toBe(false);
    expect(mock.queries.some((q) => q.sql.includes("INSERT INTO audit_logs"))).toBe(false);
    expect(mock.queries.some((q) => q.sql.includes("INSERT INTO notification_outbox"))).toBe(false);
  });
});

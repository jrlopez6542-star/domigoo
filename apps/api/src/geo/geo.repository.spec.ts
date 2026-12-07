import { Database } from "../database.js";
import { GeoRepository } from "./geo.repository.js";

function mockDatabase(
  courierRow: { id: string; status: string } | null,
  consentId: string | null = "consent-geo-1",
  options: { failOnUpsert?: boolean; activeOrder?: string; available?: boolean } = {},
): { db: Database; queries: string[]; clientQueries: string[]; getReleased: () => boolean } {
  const queries: string[] = [];
  const clientQueries: string[] = [];
  let released = false;

  const runQuery = (sql: string, target: string[]) => {
    target.push(sql);
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
    if (options.failOnUpsert === true && sql.includes("INSERT INTO courier_availabilities")) {
      return Promise.reject(new Error("fallo simulado en upsert"));
    }
    if (sql.includes("FROM couriers")) {
      return Promise.resolve({
        rows: courierRow === null ? [] : [courierRow],
        rowCount: courierRow === null ? 0 : 1,
      });
    }
    if (sql.includes("FROM orders")) {
      return Promise.resolve({
        rows: options.activeOrder ? [{ id: options.activeOrder }] : [],
        rowCount: options.activeOrder ? 1 : 0,
      });
    }
    if (sql.includes("UPDATE courier_availabilities") && options.available === false) {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
    if (sql.includes("FROM consent_records")) {
      return Promise.resolve({
        rows: consentId === null ? [] : [{ id: consentId }],
        rowCount: consentId === null ? 0 : 1,
      });
    }
    return Promise.resolve({ rows: [], rowCount: 1 });
  };

  const client = {
    query: (sql: string) => runQuery(sql, clientQueries),
    release: () => {
      released = true;
    },
  };

  const db = {
    pool: {
      connect: () => Promise.resolve(client),
      query: (sql: string) => runQuery(sql, queries),
    },
  } as unknown as Database;

  return { db, queries, clientQueries, getReleased: () => released };
}

describe("GeoRepository disponibilidad según couriers.status (ORDEN 013 / ORDEN 014)", () => {
  it("retorna missing sin upsert cuando no existe fila de domiciliario y hace ROLLBACK", async () => {
    const { db, queries, clientQueries, getReleased } = mockDatabase(null);
    const repo = new GeoRepository(db);

    const res = await repo.setAvailability("user-sin-domi", "AVAILABLE");

    expect(res).toBe("missing");
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[1]).toContain("FOR UPDATE");
    expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
    expect(clientQueries.some((q) => q.includes("courier_availabilities"))).toBe(false);
    expect(getReleased()).toBe(true);
    expect(queries).toEqual([]);
  });

  it.each(["SUSPENDED", "PENDING_VERIFICATION", "REGISTERING", "NEEDS_CHANGES", "REJECTED"])(
    "rechaza pasar a AVAILABLE cuando el domiciliario está en estado %s sin escribir en courier_availabilities",
    async (status) => {
      const { db, queries, clientQueries, getReleased } = mockDatabase({ id: "cour-1", status });
      const repo = new GeoRepository(db);

      const res = await repo.setAvailability("user-1", "AVAILABLE");

      expect(res).toBe("not-approved");
      expect(clientQueries[0]).toBe("BEGIN");
      expect(clientQueries[1]).toContain("FOR UPDATE");
      expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
      expect(clientQueries.some((q) => q.includes("courier_availabilities"))).toBe(false);
      expect(getReleased()).toBe(true);
      expect(queries).toEqual([]);
      expect(queries).toEqual([]);
    },
  );

  it.each(["SUSPENDED", "PENDING_VERIFICATION", "APPROVED"])(
    "permite pasar a OFFLINE aunque el domiciliario esté en estado %s dentro de la transacción",
    async (status) => {
      const { db, queries, clientQueries, getReleased } = mockDatabase(
        { id: "cour-1", status },
        null,
      );
      const repo = new GeoRepository(db);

      const res = await repo.setAvailability("user-1", "OFFLINE");

      expect(res).toBe("ok");
      expect(clientQueries[0]).toBe("BEGIN");
      expect(clientQueries[1]).toContain("FOR UPDATE");
      expect(clientQueries[2]).toContain("INSERT INTO courier_availabilities");
      expect(clientQueries[3]).toBe("COMMIT");
      expect(getReleased()).toBe(true);
      expect(queries).toEqual([]);
      expect(queries).toEqual([]);
    },
  );

  it("permite pasar a AVAILABLE solo cuando está APPROVED y tiene consentimiento, ejecutando upsert dentro de la transacción", async () => {
    const { db, queries, clientQueries, getReleased } = mockDatabase(
      { id: "cour-1", status: "APPROVED" },
      "consent-geo-1",
    );
    const repo = new GeoRepository(db);

    const res = await repo.setAvailability("user-1", "AVAILABLE");

    expect(res).toBe("ok");
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[1]).toContain("FOR UPDATE");
    expect(clientQueries[2]).toContain("FROM consent_records");
    expect(clientQueries[3]).toContain("INSERT INTO courier_availabilities");
    expect(clientQueries[4]).toBe("COMMIT");
    expect(getReleased()).toBe(true);
    expect(queries).toEqual([]);
  });

  it("retorna needs-consent cuando está APPROVED pero sin consentimiento de geolocalización", async () => {
    const { db, queries, clientQueries, getReleased } = mockDatabase(
      { id: "cour-1", status: "APPROVED" },
      null,
    );
    const repo = new GeoRepository(db);

    const res = await repo.setAvailability("user-1", "AVAILABLE");

    expect(res).toBe("needs-consent");
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
    expect(clientQueries.some((q) => q.includes("courier_availabilities"))).toBe(false);
    expect(getReleased()).toBe(true);
    expect(queries).toEqual([]);
  });

  it("hace ROLLBACK y libera el cliente si falla el upsert en courier_availabilities", async () => {
    const { db, queries, clientQueries, getReleased } = mockDatabase(
      { id: "cour-1", status: "APPROVED" },
      "consent-geo-1",
      { failOnUpsert: true },
    );
    const repo = new GeoRepository(db);

    await expect(repo.setAvailability("user-1", "AVAILABLE")).rejects.toThrow(
      "fallo simulado en upsert",
    );
    expect(clientQueries[0]).toBe("BEGIN");
    expect(clientQueries[1]).toContain("FOR UPDATE");
    expect(clientQueries[clientQueries.length - 1]).toBe("ROLLBACK");
    expect(clientQueries.includes("COMMIT")).toBe(false);
    expect(getReleased()).toBe(true);
    expect(queries).toEqual([]);
  });

  it("no bloquea recordPing por estado de domiciliario", async () => {
    const { db, clientQueries } = mockDatabase(
      { id: "cour-1", status: "SUSPENDED" },
      "consent-geo-1",
    );
    const repo = new GeoRepository(db);

    const res = await repo.recordPing({
      userId: "user-1",
      longitude: -73.9135,
      latitude: 4.9658,
      accuracyM: 10,
    });

    expect(res).toBe("ok");
    expect(clientQueries.some((q) => q.includes("INSERT INTO location_pings"))).toBe(true);
  });

  it.each([
    { activeOrder: "pedido-ficticio", available: false, expected: "ok" },
    { activeOrder: undefined, available: false, expected: "unavailable" },
  ])(
    "solo guarda el servicio asignado cuando disponibilidad = $available",
    async ({ activeOrder, available, expected }) => {
      const { db, clientQueries } = mockDatabase(
        { id: "cour-1", status: "APPROVED" },
        "consent-geo-1",
        {
          ...(activeOrder ? { activeOrder } : {}),
          available,
        },
      );
      const result = await new GeoRepository(db).recordPing({
        userId: "user-1",
        longitude: -73.9135,
        latitude: 4.9658,
        accuracyM: 10,
      });
      expect(result).toBe(expected);
      const query = clientQueries.find((q) => q.includes("INSERT INTO location_pings"));
      if (activeOrder) {
        expect(query).toContain("'ACTIVE_SERVICE'");
        expect(query).toContain("interval '10 seconds'");
        expect(clientQueries.find((q) => q.includes("UPDATE courier_availabilities"))).toContain(
          "state = 'AVAILABLE'",
        );
      } else {
        expect(query).toBeUndefined();
      }
    },
  );

  it("no almacena coordenadas si el consentimiento ya no está vigente", async () => {
    const { db, clientQueries } = mockDatabase({ id: "cour-1", status: "APPROVED" }, null, {
      activeOrder: "pedido-ficticio",
    });
    const result = await new GeoRepository(db).recordPing({
      userId: "user-1",
      longitude: -73.9135,
      latitude: 4.9658,
      accuracyM: 10,
    });
    expect(result).toBe("needs-consent");
    expect(
      clientQueries.some(
        (q) =>
          q.includes("INSERT INTO location_pings") || q.includes("UPDATE courier_availabilities"),
      ),
    ).toBe(false);
  });
});

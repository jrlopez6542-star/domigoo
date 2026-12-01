import { Database } from "../database.js";
import { ExpirationRepository } from "./expiration.repository.js";

describe("ExpirationRepository S-09", () => {
  it("anula ambos ciphertexts de PIN al expirar un pedido SEEKING_COURIER en la misma transacción", async () => {
    const sqls: string[] = [];
    const client = {
      query: (sql: string) => {
        sqls.push(sql);
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes("SELECT id") && sql.includes("SEEKING_COURIER")) {
          return Promise.resolve({ rows: [{ id: "ord-expired" }] });
        }
        if (sql.includes("UPDATE orders")) {
          return Promise.resolve({ rows: [], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => {},
    };
    const repo = new ExpirationRepository({
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database);

    const result = await repo.expireStale(new Date("2026-12-01T13:00:00.000Z"));
    expect(result).toEqual({ expiredOrders: 1, expiredOffers: 0 });
    expect(sqls[0]).toBe("BEGIN");
    expect(sqls[sqls.length - 1]).toBe("COMMIT");
    const updateSql = sqls.find((s) => s.includes("UPDATE orders"));
    expect(updateSql).toContain("status = 'EXPIRED'");
    expect(updateSql).toContain('"pickupPinCiphertext" = NULL');
    expect(updateSql).toContain('"deliveryPinCiphertext" = NULL');
    const updateIdx = sqls.findIndex((s) => s.includes("UPDATE orders"));
    const commitIdx = sqls.lastIndexOf("COMMIT");
    expect(updateIdx).toBeGreaterThanOrEqual(0);
    expect(commitIdx).toBeGreaterThan(updateIdx);
  });
});

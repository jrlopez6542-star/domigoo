import type { Database } from "../database.js";
import { NO_PUSH_TOKEN_MARKER, OutboxRepository } from "./outbox.repository.js";
import { RecordingPushSender } from "./push-sender.port.js";

type RecordedQuery = {
  sql: string;
  params: unknown[] | undefined;
};

function setupOutbox(options: {
  outboxRows: Array<{
    id: string;
    userId: string;
    template: string;
    payload: Record<string, unknown>;
    attemptCount: number;
  }>;
  tokensByUserId?: Record<string, string[]>;
}) {
  const queries: RecordedQuery[] = [];
  let released = false;

  const client = {
    query: (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("FROM notification_outbox")) {
        return Promise.resolve({
          rows: options.outboxRows,
          rowCount: options.outboxRows.length,
        });
      }
      if (sql.includes("FROM device_push_tokens")) {
        const userId = typeof params?.[0] === "string" ? params[0] : "";
        const tokens = options.tokensByUserId?.[userId] ?? [];
        return Promise.resolve({
          rows: tokens.map((token) => ({ token })),
          rowCount: tokens.length,
        });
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
    },
  } as unknown as Database;

  const sender = new RecordingPushSender();
  return {
    repo: new OutboxRepository(db, sender),
    sender,
    queries,
    isReleased: () => released,
  };
}

describe("OutboxRepository.drain — marcador NO_PUSH_TOKEN (ORDEN 060)", () => {
  it("marca status=SENT con lastError='NO_PUSH_TOKEN' cuando el usuario no tiene token push activo", async () => {
    const { repo, sender, queries, isReleased } = setupOutbox({
      outboxRows: [
        {
          id: "out-no-token",
          userId: "user-no-token",
          template: "OFFER_NEW",
          payload: { offerId: "off-1", orderId: "ord-1", deliveryFeeCop: 6500 },
          attemptCount: 0,
        },
      ],
      tokensByUserId: {},
    });

    const result = await repo.drain();
    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(sender.sent).toHaveLength(0);
    expect(isReleased()).toBe(true);

    const update = queries.find((q) => q.sql.includes("UPDATE notification_outbox"));
    expect(update?.sql).toContain("status = 'SENT'");
    expect(update?.sql).toContain('"lastError" = $2');
    expect(update?.params).toEqual(["out-no-token", NO_PUSH_TOKEN_MARKER]);
  });

  it("envía el push y limpia lastError=null cuando el usuario sí tiene token push activo", async () => {
    const { repo, sender, queries, isReleased } = setupOutbox({
      outboxRows: [
        {
          id: "out-with-token",
          userId: "user-with-token",
          template: "OFFER_NEW",
          payload: { offerId: "off-2", orderId: "ord-2", deliveryFeeCop: 7000 },
          attemptCount: 0,
        },
      ],
      tokensByUserId: { "user-with-token": ["fcm-tok-sintetico-1"] },
    });

    const result = await repo.drain();
    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.token).toBe("fcm-tok-sintetico-1");
    expect(isReleased()).toBe(true);

    const update = queries.find((q) => q.sql.includes("UPDATE notification_outbox"));
    expect(update?.sql).toContain("status = 'SENT'");
    expect(update?.params).toEqual(["out-with-token", null]);
  });

  it("mantiene el comportamiento de error/FAILED si el envío push falla con token activo", async () => {
    const { repo, sender, queries } = setupOutbox({
      outboxRows: [
        {
          id: "out-fail",
          userId: "user-fail",
          template: "OFFER_NEW",
          payload: { offerId: "off-3", orderId: "ord-3", deliveryFeeCop: 6000 },
          attemptCount: 4,
        },
      ],
      tokensByUserId: { "user-fail": ["fcm-tok-sintetico-2"] },
    });
    sender.failNext(1);

    const result = await repo.drain();
    expect(result).toEqual({ sent: 0, failed: 1 });
    const update = queries.find((q) => q.sql.includes("UPDATE notification_outbox"));
    expect(update?.params?.[0]).toBe("out-fail");
    expect(update?.params?.[1]).toBe(5);
    expect(update?.params?.[2]).toBe("FAILED");
    expect(update?.params?.[3]).not.toBe(NO_PUSH_TOKEN_MARKER);
  });
});

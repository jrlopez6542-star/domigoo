import { Inject, Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { Database } from "../database.js";
import {
  InvalidPushTokenError,
  PUSH_SENDER,
  PushDeliveryError,
  type PushSender,
} from "./push-sender.port.js";

export type NotificationTemplate =
  | {
      template: "OFFER_NEW";
      payload: { offerId: string; orderId: string; deliveryFeeCop: number };
    }
  | {
      template: "OFFER_WITHDRAWN";
      payload: { offerId: string; orderId: string; reason: string };
    }
  | {
      template: "ORDER_CANCELLED";
      payload: { orderId: string; status: string; reason: string };
    }
  | {
      template: "VERIFICATION_DECISION";
      payload: { caseId: string; outcome: string; reasonCode: string };
    }
  | {
      template: "OPERATIONS_COURIER_GEO_REVOKED_IN_SERVICE";
      payload: {
        courierId: string;
        orderId: string | null;
        referenceCode: string | null;
        orderStatus: string | null;
        reason: "geolocation_consent_revoked_in_service";
      };
    };

export const NO_PUSH_PROVIDER_MARKER = "NO_PUSH_PROVIDER";
export const NO_PUSH_TOKEN_MARKER = "NO_PUSH_TOKEN" as const;

const MAX_ATTEMPTS = 5;

@Injectable()
export class OutboxRepository {
  constructor(
    private readonly database: Database,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
  ) {}

  async registerPushToken(
    userId: string,
    token: string,
  ): Promise<{ id: string; platform: "ANDROID" }> {
    const inserted = await this.database.pool.query<{ id: string }>(
      `INSERT INTO device_push_tokens (id, "userId", token, platform, "lastSeenAt")
       VALUES (gen_random_uuid(), $1, $2, 'ANDROID', now())
       ON CONFLICT (token) DO UPDATE
         SET "userId" = EXCLUDED."userId",
             "revokedAt" = NULL,
             "lastSeenAt" = now()
       RETURNING id`,
      [userId, token],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) {
      throw new Error("No se pudo registrar el token push");
    }
    return { id, platform: "ANDROID" };
  }

  async revokeDevice(userId: string, id: string): Promise<void> {
    await this.database.pool.query(
      'UPDATE device_push_tokens SET "revokedAt" = now() WHERE id = $1::uuid AND "userId" = $2 AND "revokedAt" IS NULL',
      [id, userId],
    );
  }

  async listRecent(
    userId: string,
  ): Promise<Array<{ id: string; template: string; createdAt: Date }>> {
    const result = await this.database.pool.query<{
      id: string;
      template: string;
      createdAt: Date;
    }>(
      'SELECT id, template, "createdAt" FROM notification_outbox WHERE "userId" = $1 AND status <> \'CANCELLED\' ORDER BY "createdAt" DESC, id DESC LIMIT 30',
      [userId],
    );
    return result.rows;
  }

  async enqueue(userId: string, msg: NotificationTemplate, client?: PoolClient): Promise<void> {
    const executor = client ?? this.database.pool;
    await executor.query(
      `INSERT INTO notification_outbox (
         id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
       ) VALUES (gen_random_uuid(), $1, $2, $3::jsonb, 'PENDING', 0, now(), now())`,
      [userId, msg.template, JSON.stringify(msg.payload)],
    );
  }

  async drain(at?: Date): Promise<{ sent: number; failed: number }> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const rows = await client.query<{
        id: string;
        userId: string;
        template: string;
        payload: Record<string, unknown>;
        attemptCount: number;
      }>(
        `SELECT id, "userId", template, payload, "attemptCount"
         FROM notification_outbox
         WHERE status = 'PENDING' AND "availableAt" <= COALESCE($1::timestamptz, now())
         ORDER BY "createdAt" ASC
         LIMIT 50
         FOR UPDATE SKIP LOCKED`,
        [at ?? null],
      );

      let sent = 0;
      let failed = 0;

      for (const item of rows.rows) {
        const tokensRes = await client.query<{ token: string }>(
          `SELECT token
           FROM device_push_tokens
           WHERE "userId" = $1 AND "revokedAt" IS NULL`,
          [item.userId],
        );

        let delivered = false;
        try {
          for (const t of this.sender.enabled === false ? [] : tokensRes.rows) {
            try {
              await this.sender.send({
                token: t.token,
                template: item.template,
                payload: item.payload,
                eventId: item.id,
              });
              delivered = true;
            } catch (error) {
              if (!(error instanceof InvalidPushTokenError)) throw error;
              await client.query(
                'UPDATE device_push_tokens SET "revokedAt" = now() WHERE token = $1 AND "userId" = $2 AND "revokedAt" IS NULL',
                [t.token, item.userId],
              );
            }
          }
          await client.query(
            `UPDATE notification_outbox
             SET status = 'SENT', "sentAt" = now(), "lastError" = $2
             WHERE id = $1`,
            [
              item.id,
              this.sender.enabled === false
                ? NO_PUSH_PROVIDER_MARKER
                : delivered
                  ? null
                  : NO_PUSH_TOKEN_MARKER,
            ],
          );
          sent += 1;
        } catch (err) {
          const nextAttempts = item.attemptCount + 1;
          const nextStatus = nextAttempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING";
          const rawMsg = err instanceof Error ? err.message : "Error de envío push";
          const safeError = rawMsg.slice(0, 300);
          const delaySec = Math.max(
            Math.min(3600, 60 * 2 ** item.attemptCount),
            err instanceof PushDeliveryError ? err.retryAfterSeconds : 0,
          );

          await client.query(
            `UPDATE notification_outbox
             SET "attemptCount" = $2,
                 status = $3::"OutboxStatus",
                 "lastError" = $4,
                 "availableAt" = now() + make_interval(secs => $5::double precision)
             WHERE id = $1`,
            [item.id, nextAttempts, nextStatus, safeError, delaySec],
          );
          if (nextStatus === "FAILED") {
            failed += 1;
          }
        }
      }

      await client.query("COMMIT");
      return { sent, failed };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

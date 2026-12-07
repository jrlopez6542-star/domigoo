import "reflect-metadata";
import { createServer } from "node:http";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module.js";
import { readEnv } from "../config/env.js";
import { Database } from "../database.js";
import { OutboxRepository } from "../notifications/outbox.repository.js";
import { OrderClock } from "../orders/order.clock.js";
import { SubscriptionRepository } from "../subscriptions/subscription.repository.js";
import { runCloudTick } from "./cloud-run-work.js";
import { MaintenanceService } from "./maintenance.service.js";

// This entry point is a dedicated private service. In Cloud Run it MUST NOT grant
// allUsers / allAuthenticatedUsers invoker; Scheduler uses IAM OIDC with an exact audience.
async function boot(): Promise<void> {
  if (process.env["DOMIGOO_EXTERNAL_CLOCKS"] !== "1")
    throw new Error("Falta habilitar DOMIGOO_EXTERNAL_CLOCKS");
  const { port } = readEnv(process.env);
  const ctx = await NestFactory.createApplicationContext(AppModule, {
    abortOnError: false,
    logger: false,
  });
  const orders = ctx.get(OrderClock);
  const subscriptions = ctx.get(SubscriptionRepository);
  const outbox = ctx.get(OutboxRepository);
  const maintenance = ctx.get(MaintenanceService);
  const { pool } = ctx.get(Database);
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && request.url === "/health") {
      response.end('{"ok":true}');
      return;
    }
    const path = request.url;
    if (request.method !== "POST" || (path !== "/tick" && path !== "/maintenance")) {
      response.writeHead(404).end('{"ok":false}');
      return;
    }
    request.resume();
    void (async () => {
      const client = await pool.connect();
      // Use a transaction advisory lock; Neon pooled connections can switch sessions.
      try {
        await client.query("BEGIN");
        const lock = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_xact_lock($1, $2) AS locked",
          [0x444f4d49, 0x474f4f],
        );
        if (!lock.rows[0]?.locked) {
          // Ask Cloud Scheduler to retry later rather than silently drop a daily purge.
          await client.query("COMMIT");
          response.writeHead(503).end('{"ok":false,"retry":true}');
          return;
        }
        if (path === "/tick") {
          await runCloudTick({
            runTick: (now) => orders.runTick(now),
            advanceSubscriptions: (now) => subscriptions.advance(now),
            drainNotifications: (now) => outbox.drain(now),
          });
        } else {
          await maintenance.runMaintenance();
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      response.end('{"ok":true}');
    })().catch(() => {
      // Avoid printing SQL, connection strings, documents or PII.
      console.error("DOMIGOO: tarea programada fallida");
      response.writeHead(500).end('{"ok":false}');
    });
  });
  server.on("error", () => {
    console.error("DOMIGOO: no se pudo iniciar el programador");
    void ctx.close().finally(() => process.exit(1));
  });
  server.listen(port, "0.0.0.0");
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      server.close(() => {
        void ctx.close().catch(() => {
          process.exitCode = 1;
        });
      });
    });
  }
}
void boot().catch(() => {
  console.error("DOMIGOO: no se pudo iniciar el programador");
  process.exitCode = 1;
});

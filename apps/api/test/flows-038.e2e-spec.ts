import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { EMAIL_SENDER, RecordingEmailSender } from "../src/email/email-sender.port.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { OutboxRepository } from "../src/notifications/outbox.repository.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-038";

type HttpServer = Parameters<typeof request>[0];

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error("La respuesta no es un objeto");
  }
  return value as Record<string, unknown>;
}

describe("ORDEN 038 — Los flujos actuales (auth y outbox push) no envían correos y no existe endpoint público de correo (e2e)", () => {
  let app: INestApplication;
  let pool: Pool;
  let emailSender: RecordingEmailSender;
  let outbox: OutboxRepository;

  beforeAll(async () => {
    migrateDatabase(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    emailSender = new RecordingEmailSender();
    const env: AppEnv = readEnv({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      PORT: "3000",
      APP_NAME: "domigoo-test",
      PIN_PEPPER: Buffer.alloc(32, 7).toString("base64"),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_ENV)
      .useValue(env)
      .overrideProvider(EMAIL_SENDER)
      .useValue(emailSender)
      .compile();

    app = moduleRef.createNestApplication();
    applyHttpSecurity(app);
    setupOpenApi(app, env.appName);
    await app.init();
    outbox = moduleRef.get(OutboxRepository);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    emailSender.clear();
    await resetDatabase(databaseUrl);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("register, login, me, logout y el outbox push no invocan el módulo de correo y no hay endpoint público de envío", async () => {
    const http = app.getHttpServer() as HttpServer;
    const email = "sin-correo-038@example.invalid";

    const regRes = await request(http)
      .post("/v1/auth/register")
      .send({
        email,
        password,
        client: "MOBILE",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(201);
    const token = String(record(regRes.body)["token"]);

    await request(http).get("/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(200);

    await request(http).post("/v1/auth/logout").set("Authorization", `Bearer ${token}`).expect(204);

    const loginRes = await request(http)
      .post("/v1/auth/login")
      .send({ email, password, client: "MOBILE" })
      .expect(200);
    const loginToken = String(record(loginRes.body)["token"]);

    await request(http).get("/v1/auth/me").set("Authorization", `Bearer ${loginToken}`).expect(200);

    // Encolar y drenar notificación push en notification_outbox -> tampoco envía correo
    const userRow = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    const userId = String(userRow.rows[0]?.id);
    await outbox.enqueue(userId, {
      template: "VERIFICATION_DECISION",
      payload: { caseId: "case-038", outcome: "APPROVED", reasonCode: "DOCS_OK" },
    });
    const drained = await outbox.drain();
    expect(drained.sent).toBe(1);

    // No existe endpoint público para enviar correos arbitrarios
    await request(http)
      .post("/v1/email/send")
      .set("Authorization", `Bearer ${loginToken}`)
      .send({ to: email, subject: "Prueba" })
      .expect(404);
    await request(http)
      .post("/v1/emails")
      .set("Authorization", `Bearer ${loginToken}`)
      .send({ to: email, subject: "Prueba" })
      .expect(404);

    expect(emailSender.sent).toHaveLength(0);
  });
});

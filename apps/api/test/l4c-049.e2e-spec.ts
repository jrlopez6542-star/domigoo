// ORDEN 049 (L4-C). Datos ficticios.
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { testEnv } from "./test-env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";
const draft = {
  name: "Tocancipa",
  offerRadiusMeters: 3000,
  directOfferTtlSeconds: 120,
  openOfferTtlSeconds: 90,
  seekingTtlSeconds: 600,
  maxOffersPerWave: 8,
  locationFreshnessSeconds: 120,
};

type HttpServer = Parameters<typeof request>[0];
let currentApp: INestApplication | undefined;

function server(): HttpServer {
  if (currentApp === undefined) {
    throw new Error("La aplicación no arrancó");
  }
  return currentApp.getHttpServer() as HttpServer;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error("La respuesta no es un objeto");
  }
  return value as Record<string, unknown>;
}

async function createApp(env: AppEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_ENV)
    .useValue(env)
    .compile();
  const app = moduleRef.createNestApplication();
  applyHttpSecurity(app);
  setupOpenApi(app, env.appName);
  await app.init();
  return app;
}

async function admin(email: string, role: string): Promise<string> {
  const created = await request(server())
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
  const pool = new Pool({ connectionString: databaseUrl });
  const user = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
  await pool.query(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     VALUES ($1, 'Ops', $2::"PlatformRole", now(), now())`,
    [user.rows[0]?.id, role],
  );
  await pool.end();
  return String(record(created.body)["token"]);
}

describe("ORDEN 049: parámetros de asignación visibles para el domiciliario", () => {
  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    const pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`DELETE FROM operations_policies`);
    await pool.end();
    currentApp = await createApp(testEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" }));
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("exige sesión, no inventa valores sin política y devuelve solo los parámetros publicados", async () => {
    await request(server()).get("/v1/couriers/assignment-policy").expect(401);

    const ops = await admin("ops-049@example.invalid", "OPERATIONS");
    const courier = await request(server())
      .post("/v1/auth/register")
      .send({
        email: "domiciliario-049@example.invalid",
        password,
        client: "MOBILE",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(201);
    const courierToken = String(record(courier.body)["token"]);

    const none = await request(server())
      .get("/v1/couriers/assignment-policy")
      .set("Authorization", `Bearer ${courierToken}`)
      .expect(200);
    expect(none.body).toEqual({ published: false });

    const created = await request(server())
      .post("/v1/admin/policies")
      .set("Authorization", `Bearer ${ops}`)
      .send(draft)
      .expect(201);
    // Un borrador no se expone.
    const stillNone = await request(server())
      .get("/v1/couriers/assignment-policy")
      .set("Authorization", `Bearer ${courierToken}`)
      .expect(200);
    expect(stillNone.body).toEqual({ published: false });

    await request(server())
      .post("/v1/admin/policies/publish")
      .set("Authorization", `Bearer ${ops}`)
      .send({ id: String(record(created.body)["id"]) })
      .expect(201);

    const published = await request(server())
      .get("/v1/couriers/assignment-policy")
      .set("Authorization", `Bearer ${courierToken}`)
      .expect(200);
    expect(published.body).toEqual({
      published: true,
      offerRadiusMeters: draft.offerRadiusMeters,
      directOfferTtlSeconds: draft.directOfferTtlSeconds,
      openOfferTtlSeconds: draft.openOfferTtlSeconds,
      seekingTtlSeconds: draft.seekingTtlSeconds,
      maxOffersPerWave: draft.maxOffersPerWave,
      locationFreshnessSeconds: draft.locationFreshnessSeconds,
      waveIntervalSeconds: 180,
      radiusGrowthMeters: 1500,
      maxRadiusMeters: 8000,
    });
  });
});

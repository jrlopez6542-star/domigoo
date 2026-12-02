import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { activateRestaurantForTest } from "./activate-restaurant.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-035";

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

describe("ORDEN 035 - Rate limit del directorio público sin evasión por variantes de ruta (PostGIS)", () => {
  const env = readEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" });

  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    currentApp = await createApp(env);
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("variantes de /v1/public/restaurants (barra final, mayúsculas, query string y HEAD) consumen el mismo bucket public_directory en PostgreSQL y responden 429 al agotar el límite", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const previousMax = process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = "4";

    try {
      // Sembrar un restaurante activo con WhatsApp público ficticio para confirmar que cada variante enruta al controlador
      const reg = await request(server())
        .post("/v1/auth/register")
        .send({
          email: "owner-035@example.invalid",
          password,
          client: "MOBILE",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
          },
        })
        .expect(201);
      const ownerToken = String(record(reg.body)["token"]);

      const site = await request(server())
        .post("/v1/restaurants")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          legalName: "Asadero Prueba 035 SAS",
          tradeName: "Asadero Tocancipa Prueba",
          nit: "900035101",
          email: "asadero-035@example.invalid",
          phoneE164: "+57300350101",
          establishmentName: "Asadero Tocancipa Prueba",
          branchName: "Centro",
          addressLine: "Calle 35 # 2-10, Tocancipá",
          longitude: -73.9132,
          latitude: 4.9655,
        })
        .expect(201);
      const restaurantId = String(record(site.body)["id"]);
      const branchId = String(record(site.body)["branchId"]);
      await activateRestaurantForTest(pool, restaurantId, branchId);
      await pool.query(`UPDATE branches SET "publicPhone" = '+57300350999' WHERE id = $1`, [
        branchId,
      ]);
      // ORDEN 042 (L4-B): el directorio solo publica números con autorización expresa activa.
      await pool.query(
        `INSERT INTO branch_public_phone_authorizations
           (id, "branchId", "phoneE164", "statementVersion", "grantedById", "grantedAt")
         SELECT gen_random_uuid(), $1, '+57300350999', 'l4b-042-v1', m."userId", now()
         FROM restaurant_memberships m
         WHERE m."restaurantId" = $2 AND m.role = 'OWNER'
         LIMIT 1`,
        [branchId, restaurantId],
      );

      const clientIp = "198.51.100.35";

      // 4 solicitudes permitidas usando 4 variantes distintas: todas enrutan a 200 y comparten el mismo bucket
      const r1 = await request(server())
        .get("/v1/public/restaurants")
        .set("X-Forwarded-For", clientIp)
        .expect(200);
      expect(record(r1.body)["total"]).toBe(1);

      const r2 = await request(server())
        .get("/v1/public/restaurants/")
        .set("X-Forwarded-For", clientIp)
        .expect(200);
      expect(record(r2.body)["total"]).toBe(1);

      const r3 = await request(server())
        .get("/V1/Public/Restaurants")
        .set("X-Forwarded-For", clientIp)
        .expect(200);
      expect(record(r3.body)["total"]).toBe(1);

      const r4 = await request(server())
        .get("/v1/public/restaurants?q=Asadero&limit=5&offset=0")
        .set("X-Forwarded-For", clientIp)
        .expect(200);
      expect(record(r4.body)["total"]).toBe(1);

      // En PostgreSQL debe existir UNA sola fila de bucket para esta IP con count = 4
      const buckets = await pool.query<{ key: string; count: number }>(
        `SELECT key, count FROM rate_limit_buckets WHERE key LIKE 'rl:public_directory:%' ORDER BY key`,
      );
      expect(buckets.rows).toEqual([{ key: `rl:public_directory:${clientIp}`, count: 4 }]);

      // Ninguna variante (canónica, barra final, mayúsculas, query combinada ni HEAD) evade el 429
      const blockedPaths = [
        "/v1/public/restaurants",
        "/v1/public/restaurants/",
        "/V1/Public/Restaurants",
        "/V1/Public/Restaurants/?q=evasion&limit=10",
      ];
      for (const pathVariant of blockedPaths) {
        const res = await request(server())
          .get(pathVariant)
          .set("X-Forwarded-For", clientIp)
          .expect(429);
        expect(res.headers["retry-after"]).toBeDefined();
        expect(record(res.body)["message"]).toBe("Demasiadas solicitudes. Intenta más tarde.");
      }

      const headBlocked = await request(server())
        .head("/v1/public/restaurants")
        .set("X-Forwarded-For", clientIp)
        .expect(429);
      expect(headBlocked.headers["retry-after"]).toBeDefined();

      // Otra IP distinta conserva su cuota limpia
      await request(server())
        .get("/v1/public/restaurants")
        .set("X-Forwarded-For", "198.51.100.36")
        .expect(200);
    } finally {
      if (previousMax === undefined) {
        delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
      } else {
        process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = previousMax;
      }
      await pool.end();
    }
  });
});

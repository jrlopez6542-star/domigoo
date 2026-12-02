import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { INVALID_NIT_MESSAGE } from "../src/restaurants/nit.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";
import { testEnv } from "./test-env.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-027";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migration027SqlPath = path.resolve(
  __dirname,
  "../prisma/migrations/20261130120000_orden_027_normalize_restaurant_nit/migration.sql",
);

type HttpServer = Parameters<typeof request>[0];
let currentApp: INestApplication | undefined;

function server(): HttpServer {
  if (currentApp === undefined) {
    throw new Error("La aplicación no arrancó");
  }
  return currentApp.getHttpServer() as HttpServer;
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

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error("La respuesta no es un objeto");
  }
  return value as Record<string, unknown>;
}

function sessionCookie(headers: Record<string, unknown>): string {
  const raw = headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const first = list.find((c): c is string => typeof c === "string");
  if (first === undefined) {
    throw new Error("Falta Set-Cookie de sesión");
  }
  return first.split(";")[0] ?? first;
}

async function registerRestaurantOwner(email: string): Promise<string> {
  const res = await request(server())
    .post("/v1/auth/register")
    .send({
      email,
      password,
      client: "WEB",
      role: "RESTAURANT",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  return sessionCookie(res.headers);
}

async function tableCount(pool: Pool, table: string): Promise<number> {
  const res = await pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM ${table}`);
  return res.rows[0]?.total ?? 0;
}

function siteBody(suffix: string, nit: string): Record<string, unknown> {
  return {
    legalName: `Restaurante Ficticio ${suffix} SAS`,
    tradeName: `Comercio ${suffix}`,
    nit,
    email: `rest-${suffix}@example.invalid`,
    phoneE164: `+57300127${suffix.padStart(4, "0").slice(-4)}`,
    establishmentName: `Sede ${suffix}`,
    branchName: "Centro",
    addressLine: `Calle 27 # 4-${suffix}, Tocancipá`,
    longitude: -73.9125,
    latitude: 4.9652,
  };
}

describe("ORDEN 027 — Normalización del NIT y migración segura (PostGIS)", () => {
  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    currentApp = await createApp(testEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" }));
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("1) crear con '900123456-7' guarda '9001234567' y luego '9001234567', '900.123.456-7' y '900 123 456 7' devuelven 409 sin crear filas", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const owner1 = await registerRestaurantOwner("nit-1a@example.invalid");
      const owner2 = await registerRestaurantOwner("nit-1b@example.invalid");

      const created = await request(server())
        .post("/v1/restaurants")
        .set("Cookie", owner1)
        .send(siteBody("01", "900123456-7"))
        .expect(201);
      const restId = String(record(created.body)["id"]);

      const stored = await pool.query<{ nit: string }>(
        `SELECT nit FROM restaurants WHERE id = $1`,
        [restId],
      );
      expect(stored.rows[0]?.nit).toBe("9001234567");

      const restaurantsBefore = await tableCount(pool, "restaurants");
      const establishmentsBefore = await tableCount(pool, "establishments");
      const branchesBefore = await tableCount(pool, "branches");

      for (const variant of ["9001234567", "900.123.456-7", "900 123 456 7"]) {
        const dup = await request(server())
          .post("/v1/restaurants")
          .set("Cookie", owner2)
          .send(siteBody("02", variant))
          .expect(409);
        expect(record(dup.body)).toEqual({ message: "Ya existe un restaurante con ese NIT" });
      }

      expect(await tableCount(pool, "restaurants")).toBe(restaurantsBefore);
      expect(await tableCount(pool, "establishments")).toBe(establishmentsBefore);
      expect(await tableCount(pool, "branches")).toBe(branchesBefore);
    } finally {
      await pool.end();
    }
  });

  it("2) al revés: crear con '9019876543' y luego con '901987654-3' o '901.987.654-3' devuelve 409 sin crear filas", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const owner1 = await registerRestaurantOwner("nit-2a@example.invalid");
      const owner2 = await registerRestaurantOwner("nit-2b@example.invalid");

      await request(server())
        .post("/v1/restaurants")
        .set("Cookie", owner1)
        .send(siteBody("03", "9019876543"))
        .expect(201);

      const restaurantsBefore = await tableCount(pool, "restaurants");
      for (const variant of ["901987654-3", "901.987.654-3", "901 987 654 3"]) {
        const dup = await request(server())
          .post("/v1/restaurants")
          .set("Cookie", owner2)
          .send(siteBody("04", variant))
          .expect(409);
        expect(record(dup.body)).toEqual({ message: "Ya existe un restaurante con ese NIT" });
      }
      expect(await tableCount(pool, "restaurants")).toBe(restaurantsBefore);
    } finally {
      await pool.end();
    }
  });

  it("3) NIT vacío, solo separadores, con letras o longitud inválida responde 422 en español sin ids internos ni filas", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const owner = await registerRestaurantOwner("nit-3@example.invalid");
      const restaurantsBefore = await tableCount(pool, "restaurants");

      for (const badNit of ["", "   ", "---", "900.123.456-K", "1234", "9".repeat(21)]) {
        const res = await request(server())
          .post("/v1/restaurants")
          .set("Cookie", owner)
          .send(siteBody("05", badNit))
          .expect(422);
        expect(record(res.body)).toEqual({ message: INVALID_NIT_MESSAGE });
      }

      expect(await tableCount(pool, "restaurants")).toBe(restaurantsBefore);
    } finally {
      await pool.end();
    }
  });

  it("4) migración 027 con filas preexistentes: sin conflicto normaliza y activa CHECK; con conflicto falla sin modificar ninguna fila ni exponer datos personales", async () => {
    const migrationSql = fs.readFileSync(migration027SqlPath, "utf8");
    const pool = new Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      // Caso A: filas preexistentes con y sin guion, SIN conflicto
      await client.query("BEGIN");
      await client.query(
        `ALTER TABLE "restaurants" DROP CONSTRAINT IF EXISTS "restaurants_nit_digits_check"`,
      );
      await client.query(
        `INSERT INTO restaurants (id, "legalName", "tradeName", nit, email, "phoneE164", status, "createdAt", "updatedAt")
         VALUES
           ('11111111-1111-4111-8111-111111111101', 'Sin Conflicto Uno SAS', 'Uno', '900.555.001-2', 'uno-mig@example.invalid', '+573005550001', 'DRAFT', now(), now()),
           ('11111111-1111-4111-8111-111111111102', 'Sin Conflicto Dos SAS', 'Dos', '9005550023', 'dos-mig@example.invalid', '+573005550002', 'DRAFT', now(), now())`,
      );
      await client.query(migrationSql);

      const afterClean = await client.query<{ id: string; nit: string }>(
        `SELECT id, nit FROM restaurants ORDER BY id ASC`,
      );
      expect(afterClean.rows).toEqual([
        { id: "11111111-1111-4111-8111-111111111101", nit: "9005550012" },
        { id: "11111111-1111-4111-8111-111111111102", nit: "9005550023" },
      ]);

      // El CHECK rechaza un INSERT crudo con guion
      let checkErrorCode: string | undefined;
      await client.query("SAVEPOINT check_insert");
      try {
        await client.query(
          `INSERT INTO restaurants (id, "legalName", "tradeName", nit, email, "phoneE164", status, "createdAt", "updatedAt")
           VALUES ('11111111-1111-4111-8111-111111111103', 'Crudo SAS', 'Crudo', '900111222-1', 'crudo@example.invalid', '+573005550003', 'DRAFT', now(), now())`,
        );
      } catch (err) {
        checkErrorCode = (err as { code?: string }).code;
        await client.query("ROLLBACK TO SAVEPOINT check_insert");
      }
      expect(checkErrorCode).toBe("23514");
      await client.query("ROLLBACK");

      // Caso B: filas preexistentes CON conflicto al normalizar -> migración FALLA y NO modifica ni borra ninguna fila
      await client.query("BEGIN");
      await client.query(
        `ALTER TABLE "restaurants" DROP CONSTRAINT IF EXISTS "restaurants_nit_digits_check"`,
      );
      await client.query(
        `INSERT INTO restaurants (id, "legalName", "tradeName", nit, email, "phoneE164", status, "createdAt", "updatedAt")
         VALUES
           ('22222222-2222-4222-8222-222222222201', 'Conflicto Alfa SAS', 'Alfa', '900.777.001-8', 'alfa-privado@example.invalid', '+573007770001', 'ACTIVE', now(), now()),
           ('22222222-2222-4222-8222-222222222202', 'Conflicto Beta SAS', 'Beta', '9007770018', 'beta-privado@example.invalid', '+573007770002', 'ACTIVE', now(), now()),
           ('22222222-2222-4222-8222-222222222203', 'No Conflicto Gamma SAS', 'Gamma', '900.888.002-4', 'gamma-privado@example.invalid', '+573008880003', 'DRAFT', now(), now())`,
      );

      let conflictMessage = "";
      await client.query("SAVEPOINT try_conflict_migration");
      try {
        await client.query(migrationSql);
      } catch (err) {
        conflictMessage = err instanceof Error ? err.message : String(err);
        await client.query("ROLLBACK TO SAVEPOINT try_conflict_migration");
      }
      expect(conflictMessage).toContain("9007770018");
      // Sin datos personales en el error
      expect(conflictMessage).not.toContain("alfa-privado@example.invalid");
      expect(conflictMessage).not.toContain("beta-privado@example.invalid");
      expect(conflictMessage).not.toContain("+573007770001");
      expect(conflictMessage).not.toContain("Conflicto Alfa");

      // Ninguna fila fue borrada, fusionada ni modificada (incluso la fila sin conflicto sigue igual)
      const afterConflict = await client.query<{ id: string; nit: string }>(
        `SELECT id, nit FROM restaurants ORDER BY id ASC`,
      );
      expect(afterConflict.rows).toEqual([
        { id: "22222222-2222-4222-8222-222222222201", nit: "900.777.001-8" },
        { id: "22222222-2222-4222-8222-222222222202", nit: "9007770018" },
        { id: "22222222-2222-4222-8222-222222222203", nit: "900.888.002-4" },
      ]);
      await client.query("ROLLBACK");
    } finally {
      client.release();
      await pool.end();
    }
  });
});

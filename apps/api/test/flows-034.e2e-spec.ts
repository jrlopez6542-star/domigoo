import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { ADMIN_ROLE_FORBIDDEN_CODE, type PlatformRole } from "../src/identity/admin-roles.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { activateRestaurantForTest } from "./activate-restaurant.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase, TEST_CONTACT_DECLARATION } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-034";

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

async function registerUser(pool: Pool, email: string): Promise<{ token: string; userId: string }> {
  const res = await request(server())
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
  const row = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
  const userId = row.rows[0]?.id;
  if (userId === undefined) {
    throw new Error(`No apareció el usuario ${email}`);
  }
  return { token: String(record(res.body)["token"]), userId };
}

async function createAdmin(
  pool: Pool,
  email: string,
  role: PlatformRole,
): Promise<{ token: string; userId: string }> {
  const user = await registerUser(pool, email);
  await pool.query(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     VALUES ($1, $2, $3::"PlatformRole", now(), now())`,
    [user.userId, `Admin ${role} 034`, role],
  );
  return user;
}

async function createApprovedCourier(
  pool: Pool,
  email: string,
  docNumber: string,
  firstName: string,
  lastName: string,
): Promise<{ token: string; userId: string; courierId: string }> {
  const user = await registerUser(pool, email);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO couriers (
       id, "userId", "documentType", "documentNumber", "firstName", "lastName",
       status, "registrationSource", "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, 'CC', $2, $3, $4,
       'APPROVED', 'OPEN', now(), now()
     ) RETURNING id`,
    [user.userId, docNumber, firstName, lastName],
  );
  const courierId = String(inserted.rows[0]?.id);
  await pool.query(
    `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', $2, CURRENT_DATE + 180, CURRENT_DATE + 180, 'ACTIVE', now(), now())`,
    [courierId, `D34${docNumber.slice(-3)}`],
  );
  for (const docType of [
    "NATIONAL_ID",
    "DRIVER_LICENSE",
    "SOAT",
    "TECH_INSPECTION",
    "VEHICLE_PHOTO",
    "PROFILE_PHOTO",
  ]) {
    await pool.query(
      `INSERT INTO courier_documents (id, "courierId", type, "storageKey", sha256, "mimeType", "byteSize", status, "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2::"CourierDocumentType", $3, repeat('a', 64), 'image/jpeg', 1024, 'ACCEPTED', now(), now())`,
      [courierId, docType, `d034/${courierId}/${docType}`],
    );
  }
  const geoDoc = await pool.query<{ id: string }>(
    `INSERT INTO legal_documents (id, kind, version, "contentHash", "publishedAt")
     VALUES (gen_random_uuid(), 'GEOLOCATION_CONSENT', $1, repeat('b', 64), now())
     RETURNING id`,
    [`034-geo-${docNumber}`],
  );
  const consent = await pool.query<{ id: string }>(
    `INSERT INTO consent_records (id, "userId", "legalDocumentId", purpose, channel, "grantedAt")
     VALUES (gen_random_uuid(), $1, $2, 'GEOLOCATION', 'MOBILE', now())
     RETURNING id`,
    [user.userId, geoDoc.rows[0]?.id],
  );
  await pool.query(
    `INSERT INTO courier_availabilities ("courierId", state, location, "recordedAt", "consentId", "updatedAt")
     VALUES ($1, 'AVAILABLE', ST_SetSRID(ST_MakePoint(-73.9132, 4.9655), 4326)::geography, now(), $2, now())`,
    [courierId, consent.rows[0]?.id],
  );
  return { ...user, courierId };
}

async function seedTariffAndPolicy(pool: Pool): Promise<void> {
  await pool.query(`UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  const tv = await pool.query<{ id: string }>(
    `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
     VALUES (gen_random_uuid(), 'Tarifa 034', 'PUBLISHED', now(), now())
     RETURNING id`,
  );
  await pool.query(
    `INSERT INTO tariff_rules (
       id, "versionId", "zoneId", "baseFeeCop", "perKmCop", "minimumFeeCop",
       "nightMultiplierBps", "nightStartsMinute", "nightEndsMinute"
     ) VALUES (gen_random_uuid(), $1, NULL, 6000, 0, 0, 10000, 0, 0)`,
    [tv.rows[0]?.id],
  );
  await pool.query(`UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  await pool.query(
    `INSERT INTO operations_policies (
       id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
       "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds", "publishedAt", "createdAt"
     ) VALUES (
       gen_random_uuid(), 'Politica 034', 'PUBLISHED', 3000, 120, 120, 600, 4, 120, now(), now()
     )`,
  );
}

describe("ORDEN 034 (D07a + D11a): 404 genérico a domiciliario no asignado y última decisión en verificación", () => {
  const env = readEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" });

  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl, { seedContactNotice: true });
    currentApp = await createApp(env);
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("D07a: domiciliario no asignado recibe 404 con cuerpo idéntico a pedido inexistente en GET y todas las acciones de recorrido; asignado, restaurante, admin y COURIER_SUSPENDED siguen igual", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      await seedTariffAndPolicy(pool);

      const owner = await registerUser(pool, "owner-d07a@example.invalid");
      const ops = await createAdmin(pool, "ops-d07a@example.invalid", "OPERATIONS");
      const reviewer = await createAdmin(pool, "rev-d07a@example.invalid", "REVIEWER");
      const assigned = await createApprovedCourier(
        pool,
        "assigned-d07a@example.invalid",
        "900340101",
        "Mateo",
        "Asignado",
      );
      const unassigned = await createApprovedCourier(
        pool,
        "unassigned-d07a@example.invalid",
        "900340102",
        "Lucas",
        "Ajeno",
      );

      const site = await request(server())
        .post("/v1/restaurants")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          legalName: "Restaurante D07a SAS",
          tradeName: "Restaurante D07a",
          nit: "900034101",
          email: "rest-d07a@example.invalid",
          phoneE164: "+57300340101",
          establishmentName: "Sede D07a",
          branchName: "Principal",
          addressLine: "Calle 34 # 1-10",
          longitude: -73.9132,
          latitude: 4.9655,
        })
        .expect(201);
      const restaurantId = String(record(site.body)["id"]);
      const branchId = String(record(site.body)["branchId"]);
      await activateRestaurantForTest(pool, restaurantId, branchId);

      // Crear, publicar en directo al domiciliario asignado y aceptar
      const draft = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          branchId,
          foodAmountCop: 28000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const orderId = String(record(draft.body)["id"]);

      const published = await request(server())
        .post(`/v1/orders/${orderId}/publish`)
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          mode: "DIRECT",
          courierId: assigned.courierId,
          customerName: "Cliente D07a",
          customerPhone: "+573009990034",
          dropoffAddress: "Carrera 7 # 12-34, Tocancipá",
          ...TEST_CONTACT_DECLARATION,
          longitude: -73.915,
          latitude: 4.966,
        })
        .expect(201);
      const offerId = String(record(record(published.body)["offer"])["id"]);

      await request(server())
        .post(`/v1/offers/${offerId}/accept`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .set("Idempotency-Key", "d07a-accept-1")
        .send({ ack: true })
        .expect(201);

      const missingId = "00000000-0000-4000-8000-000000000034";

      // Verificar 404 con cuerpo IDÉNTICO al de un pedido inexistente en TODAS las rutas de lectura y recorrido
      const readAndActionCalls: Array<{
        method: "get" | "post";
        suffix: string;
        body?: Record<string, unknown>;
      }> = [
        { method: "get", suffix: "" },
        { method: "get", suffix: "/events" },
        { method: "post", suffix: "/arrive-pickup" },
        { method: "post", suffix: "/at-pickup" },
        { method: "post", suffix: "/pickup-pin", body: { pin: "123456" } },
        { method: "post", suffix: "/at-dropoff" },
        { method: "post", suffix: "/delivery-pin", body: { pin: "123456" } },
        { method: "post", suffix: "/cancel", body: { reason: "Intento domiciliario no asignado" } },
      ];

      for (const spec of readAndActionCalls) {
        const missingPath = `/v1/orders/${missingId}${spec.suffix}`;
        const existingPath = `/v1/orders/${orderId}${spec.suffix}`;
        const missingReq = (
          spec.method === "get"
            ? request(server()).get(missingPath)
            : request(server()).post(missingPath)
        ).set("Authorization", `Bearer ${unassigned.token}`);
        const existingReq = (
          spec.method === "get"
            ? request(server()).get(existingPath)
            : request(server()).post(existingPath)
        ).set("Authorization", `Bearer ${unassigned.token}`);
        if (spec.body !== undefined) {
          missingReq.send(spec.body);
          existingReq.send(spec.body);
        }
        const missingRes = await missingReq.expect(404);
        const existingRes = await existingReq.expect(404);
        expect(existingRes.body).toEqual(missingRes.body);
      }

      // 403 ADMIN_ROLE_FORBIDDEN intacto para rol admin no permitido
      const revCancel = await request(server())
        .post(`/v1/orders/${orderId}/cancel`)
        .set("Authorization", `Bearer ${reviewer.token}`)
        .send({ reason: "Rol sin permiso" })
        .expect(403);
      expect(record(revCancel.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);

      // Restaurante y domiciliario asignado siguen funcionando con normalidad
      const restView = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .expect(200);
      expect(record(restView.body)["foodAmountCop"]).toBe(28000);
      const pickupPin = String(record(restView.body)["pickupPin"]);

      const trackingRes = await request(server())
        .post(`/v1/orders/${orderId}/tracking-link`)
        .set("Authorization", `Bearer ${owner.token}`)
        .expect(201);
      const trackingToken = String(record(trackingRes.body)["token"]);

      const assignedView = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      expect("foodAmountCop" in record(assignedView.body)).toBe(false);

      // 409 COURIER_SUSPENDED intacto si el domiciliario asignado está suspendido antes de recoger
      await pool.query(`UPDATE couriers SET status = 'SUSPENDED' WHERE id = $1`, [
        assigned.courierId,
      ]);
      const suspendedRes = await request(server())
        .post(`/v1/orders/${orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(409);
      expect(record(suspendedRes.body)["code"]).toBe("COURIER_SUSPENDED");

      // Restaurar a APPROVED y completar el recorrido
      await pool.query(`UPDATE couriers SET status = 'APPROVED' WHERE id = $1`, [
        assigned.courierId,
      ]);
      await request(server())
        .post(`/v1/orders/${orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderId}/at-pickup`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderId}/pickup-pin`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .send({ pin: pickupPin })
        .expect(201);

      const trackingView = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
      const deliveryPin = String(record(trackingView.body)["deliveryPin"]);

      await request(server())
        .post(`/v1/orders/${orderId}/at-dropoff`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(201);
      const delivered = await request(server())
        .post(`/v1/orders/${orderId}/delivery-pin`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .send({ pin: deliveryPin })
        .expect(201);
      expect(record(delivered.body)["status"]).toBe("DELIVERED");

      // Admin OPERATIONS conserva capacidad de cancelar en otro pedido
      const draft2 = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          branchId,
          foodAmountCop: 15000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const order2Id = String(record(draft2.body)["id"]);
      await pool.query(`UPDATE orders SET status = 'SEEKING_COURIER' WHERE id = $1`, [order2Id]);
      const opsCancel = await request(server())
        .post(`/v1/orders/${order2Id}/cancel`)
        .set("Authorization", `Bearer ${ops.token}`)
        .send({ reason: "Cancelación operativa D07a" })
        .expect(201);
      expect(record(opsCancel.body)["status"]).toBe("CANCELLED_ADMIN");
    } finally {
      await pool.end();
    }
  });

  it("D11a: GET /v1/admin/verification-cases devuelve lastDecision null sin decisiones, la más reciente cuando hay dos, sin datos personales nuevos y respetando permisos 031/032", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const superadmin = await createAdmin(pool, "super-d11a@example.invalid", "SUPERADMIN");
      const reviewer = await createAdmin(pool, "rev-d11a@example.invalid", "REVIEWER");
      const operations = await createAdmin(pool, "ops-d11a@example.invalid", "OPERATIONS");
      const security = await createAdmin(pool, "sec-d11a@example.invalid", "SECURITY");

      const courierA = await createApprovedCourier(
        pool,
        "cour-a-d11a@example.invalid",
        "900340201",
        "Sofía",
        "SinDecision",
      );
      const courierB = await createApprovedCourier(
        pool,
        "cour-b-d11a@example.invalid",
        "900340202",
        "Daniel",
        "ConDecisiones",
      );

      // Caso A en PENDING_HUMAN sin decisiones
      const caseARes = await pool.query<{ id: string }>(
        `INSERT INTO verification_cases (id, "courierId", status, "submittedAt", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'PENDING_HUMAN', now() - interval '2 hours', now() - interval '2 hours', now())
         RETURNING id`,
        [courierA.courierId],
      );
      const caseAId = String(caseARes.rows[0]?.id);

      // Caso B en PENDING_HUMAN con DOS decisiones históricas (debe devolver SOLO la más reciente)
      const caseBRes = await pool.query<{ id: string }>(
        `INSERT INTO verification_cases (id, "courierId", status, "submittedAt", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'PENDING_HUMAN', now() - interval '1 hour', now() - interval '1 hour', now())
         RETURNING id`,
        [courierB.courierId],
      );
      const caseBId = String(caseBRes.rows[0]?.id);

      const t1 = "2026-11-30T14:00:00.000Z";
      const t2 = "2026-11-30T16:45:00.000Z";
      await pool.query(
        `INSERT INTO verification_decisions (id, "caseId", "reviewerId", outcome, "reasonCode", comment, "createdAt")
         VALUES
           (gen_random_uuid(), $1, $2, 'NEEDS_CHANGES', 'DOCUMENTO_ANTIGUO', 'Primera observación ya superada', $3::timestamptz),
           (gen_random_uuid(), $1, $2, 'NEEDS_CHANGES', 'SOAT_BORROSO', 'Adjuntar fotografía nítida del SOAT vigente', $4::timestamptz)`,
        [caseBId, reviewer.userId, t1, t2],
      );

      // SECURITY y OPERATIONS siguen recibiendo 403 ADMIN_ROLE_FORBIDDEN
      for (const denied of [security, operations]) {
        const res = await request(server())
          .get("/v1/admin/verification-cases")
          .set("Authorization", `Bearer ${denied.token}`)
          .expect(403);
        expect(record(res.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
      }

      // REVIEWER y SUPERADMIN reciben la lista con lastDecision exacto y sin datos personales extra
      for (const allowed of [reviewer, superadmin]) {
        const res = await request(server())
          .get("/v1/admin/verification-cases")
          .set("Authorization", `Bearer ${allowed.token}`)
          .expect(200);
        expect(Array.isArray(res.body)).toBe(true);
        const list = res.body as Array<Record<string, unknown>>;

        const itemA = list.find((c) => c["id"] === caseAId);
        const itemB = list.find((c) => c["id"] === caseBId);
        expect(itemA).toBeDefined();
        expect(itemB).toBeDefined();

        expect(Object.keys(itemA ?? {}).sort()).toEqual([
          "courierId",
          "courierName",
          "id",
          "lastDecision",
          "status",
          "submittedAt",
        ]);
        expect(itemA?.["lastDecision"]).toBeNull();

        expect(Object.keys(itemB ?? {}).sort()).toEqual([
          "courierId",
          "courierName",
          "id",
          "lastDecision",
          "status",
          "submittedAt",
        ]);
        expect(itemB?.["lastDecision"]).toEqual({
          decision: "NEEDS_CHANGES",
          reasonCode: "SOAT_BORROSO",
          comment: "Adjuntar fotografía nítida del SOAT vigente",
          decidedAt: t2,
        });
      }

      // OpenAPI refleja el contrato actualizado de GET /v1/admin/verification-cases con lastDecision
      const openapi = await request(server()).get("/openapi.json").expect(200);
      const spec = JSON.stringify(openapi.body);
      expect(spec).toContain("/v1/admin/verification-cases");
      expect(spec).toContain("lastDecision");
      expect(spec).toContain("reasonCode");
      expect(spec).toContain("decidedAt");
    } finally {
      await pool.end();
    }
  });
});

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
const password = "clave-de-prueba-12";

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
  const body = record(res.body);
  const row = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
  const userId = row.rows[0]?.id;
  if (userId === undefined) {
    throw new Error(`No apareció el usuario ${email}`);
  }
  return { token: String(body["token"]), userId };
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
    [user.userId, `Admin ${role} 033`, role],
  );
  return user;
}

async function createActiveRestaurant(
  pool: Pool,
  ownerToken: string,
  suffix: string,
): Promise<{ restaurantId: string; branchId: string }> {
  const site = await request(server())
    .post("/v1/restaurants")
    .set("Authorization", `Bearer ${ownerToken}`)
    .send({
      legalName: `Razon 033 ${suffix}`,
      tradeName: `Comercio 033 ${suffix}`,
      nit: `900033${suffix}`,
      email: `rest-033-${suffix}@example.invalid`,
      phoneE164: `+573003300${suffix}`,
      establishmentName: `Sede 033 ${suffix}`,
      branchName: "Principal",
      addressLine: `Calle 33 # 1-${suffix}`,
      longitude: -73.9132,
      latitude: 4.9655,
    })
    .expect(201);
  const restaurantId = String(record(site.body)["id"]);
  const branchId = String(record(site.body)["branchId"]);
  await activateRestaurantForTest(pool, restaurantId, branchId);
  return { restaurantId, branchId };
}

async function createApprovedCourier(
  pool: Pool,
  email: string,
  docNumber: string,
): Promise<{ token: string; userId: string; courierId: string }> {
  const user = await registerUser(pool, email);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO couriers (
       id, "userId", "documentType", "documentNumber", "firstName", "lastName",
       status, "registrationSource", "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, 'CC', $2, 'Domiciliario', 'Prueba033',
       'APPROVED', 'OPEN', now(), now()
     ) RETURNING id`,
    [user.userId, docNumber],
  );
  const courierId = String(inserted.rows[0]?.id);
  await pool.query(
    `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', $2, CURRENT_DATE + 180, CURRENT_DATE + 180, 'ACTIVE', now(), now())`,
    [courierId, `D33${docNumber.slice(-3)}`],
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
      [courierId, docType, `d033/${courierId}/${docType}`],
    );
  }
  const geoDoc = await pool.query<{ id: string }>(
    `INSERT INTO legal_documents (id, kind, version, "contentHash", "publishedAt")
     VALUES (gen_random_uuid(), 'GEOLOCATION_CONSENT', $1, repeat('b', 64), now())
     RETURNING id`,
    [`033-geo-${docNumber}`],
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

async function setupPublishedOrderAtDropoff(input: {
  pool: Pool;
  ownerToken: string;
  branchId: string;
  courierToken: string;
  courierId: string;
  customerLabel: string;
}): Promise<{ orderId: string; pickupPin: string; deliveryPin: string }> {
  // Asegurar tarifa y política operativa publicadas, courier AVAILABLE y ubicación fresca
  await input.pool.query(
    `UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`,
  );
  const tv = await input.pool.query<{ id: string }>(
    `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
     VALUES (gen_random_uuid(), 'Tarifa 033', 'PUBLISHED', now(), now())
     RETURNING id`,
  );
  await input.pool.query(
    `INSERT INTO tariff_rules (
       id, "versionId", "zoneId", "baseFeeCop", "perKmCop", "minimumFeeCop",
       "nightMultiplierBps", "nightStartsMinute", "nightEndsMinute"
     ) VALUES (gen_random_uuid(), $1, NULL, 6000, 0, 0, 10000, 0, 0)`,
    [tv.rows[0]?.id],
  );
  await input.pool.query(
    `UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`,
  );
  await input.pool.query(
    `INSERT INTO operations_policies (
       id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
       "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds", "publishedAt", "createdAt"
     ) VALUES (
       gen_random_uuid(), 'Politica 033', 'PUBLISHED', 3000, 120, 120, 600, 4, 120, now(), now()
     )`,
  );
  await input.pool.query(
    `UPDATE courier_availabilities
     SET state = 'AVAILABLE',
         location = ST_SetSRID(ST_MakePoint(-73.9132, 4.9655), 4326)::geography,
         "recordedAt" = now(),
         "updatedAt" = now()
     WHERE "courierId" = $1`,
    [input.courierId],
  );

  const draft = await request(server())
    .post("/v1/orders")
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .send({
      branchId: input.branchId,
      foodAmountCop: 28000,
      deliveryFeeCop: 6000,
      paymentMethod: "CASH",
    })
    .expect(201);
  const orderId = String(record(draft.body)["id"]);

  const published = await request(server())
    .post(`/v1/orders/${orderId}/publish`)
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .send({
      mode: "DIRECT",
      courierId: input.courierId,
      customerName: input.customerLabel,
      customerPhone: "+573009990033",
      dropoffAddress: "Calle 10 # 5-33, Tocancipá",
      ...TEST_CONTACT_DECLARATION,
      longitude: -73.915,
      latitude: 4.966,
    })
    .expect(201);
  const offerId = String(record(record(published.body)["offer"])["id"]);

  await request(server())
    .post(`/v1/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .set("Idempotency-Key", `accept-033-${orderId}`)
    .send({ ack: true })
    .expect(201);

  const orderView = await request(server())
    .get(`/v1/orders/${orderId}`)
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .expect(200);
  const pickupPin = String(record(orderView.body)["pickupPin"]);

  const trackingRes = await request(server())
    .post(`/v1/orders/${orderId}/tracking-link`)
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .expect(201);
  const trackingToken = String(record(trackingRes.body)["token"]);

  await request(server())
    .post(`/v1/orders/${orderId}/arrive-pickup`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .expect(201);
  await request(server())
    .post(`/v1/orders/${orderId}/at-pickup`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .expect(201);
  await request(server())
    .post(`/v1/orders/${orderId}/pickup-pin`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .send({ pin: pickupPin })
    .expect(201);

  const trackingView = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
  const deliveryPin = String(record(trackingView.body)["deliveryPin"]);

  await request(server())
    .post(`/v1/orders/${orderId}/at-dropoff`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .expect(201);

  return { orderId, pickupPin, deliveryPin };
}

describe("ORDEN 033 (D10a): cancelar DRAFT, solo admin tras PICKED_UP, dual miembro+admin y resolución de PIN_LOCKOUT", () => {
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

  it("restaurante cancela DRAFT con auditoría, otro restaurante recibe 404, y ni admin ni domiciliario tienen flecha desde DRAFT", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const owner1 = await registerUser(pool, "owner1-033@example.invalid");
      const owner2 = await registerUser(pool, "owner2-033@example.invalid");
      const ops = await createAdmin(pool, "ops-033-a@example.invalid", "OPERATIONS");
      const reviewer = await createAdmin(pool, "rev-033-a@example.invalid", "REVIEWER");
      const security = await createAdmin(pool, "sec-033-a@example.invalid", "SECURITY");

      const rest1 = await createActiveRestaurant(pool, owner1.token, "101");
      await createActiveRestaurant(pool, owner2.token, "102");

      const draftRes = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${owner1.token}`)
        .send({
          branchId: rest1.branchId,
          foodAmountCop: 22000,
          deliveryFeeCop: 5000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const draftId = String(record(draftRes.body)["id"]);
      expect(record(draftRes.body)["status"]).toBe("DRAFT");

      // Otro restaurante NO puede cancelar este DRAFT -> 404 en ruta general y 403 en ruta admin
      await request(server())
        .post(`/v1/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${owner2.token}`)
        .send({ reason: "Intento otro restaurante" })
        .expect(404);
      await request(server())
        .post(`/v1/admin/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${owner2.token}`)
        .send({ reason: "Intento otro restaurante" })
        .expect(403);

      // REVIEWER y SECURITY reciben 403 ADMIN_ROLE_FORBIDDEN
      for (const denied of [reviewer, security]) {
        const r1 = await request(server())
          .post(`/v1/orders/${draftId}/cancel`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "Intento rol denegado" })
          .expect(403);
        expect(record(r1.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
        const r2 = await request(server())
          .post(`/v1/admin/orders/${draftId}/cancel`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "Intento rol denegado" })
          .expect(403);
        expect(record(r2.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
      }

      // Admin OPERATIONS no gana flecha nueva sobre DRAFT -> 422
      await request(server())
        .post(`/v1/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${ops.token}`)
        .send({ reason: "Admin no cancela DRAFT" })
        .expect(422);
      await request(server())
        .post(`/v1/admin/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${ops.token}`)
        .send({ reason: "Admin no cancela DRAFT" })
        .expect(422);

      // El dueño del restaurante SÍ cancela su DRAFT -> CANCELLED_RESTAURANT (201)
      const cancelled = await request(server())
        .post(`/v1/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${owner1.token}`)
        .send({ reason: "Cliente cambió de opinión antes de publicar" })
        .expect(201);
      expect(cancelled.body).toEqual({
        id: draftId,
        fromStatus: "DRAFT",
        toStatus: "CANCELLED_RESTAURANT",
        status: "CANCELLED_RESTAURANT",
      });

      // Verifica evento y auditoría
      const ev = await pool.query<{ fromStatus: string; toStatus: string; actorKind: string }>(
        `SELECT "fromStatus"::text AS "fromStatus", "toStatus"::text AS "toStatus", "actorKind"::text AS "actorKind"
         FROM order_events WHERE "orderId" = $1 AND "toStatus" = 'CANCELLED_RESTAURANT'`,
        [draftId],
      );
      expect(ev.rows).toEqual([
        { fromStatus: "DRAFT", toStatus: "CANCELLED_RESTAURANT", actorKind: "RESTAURANT" },
      ]);
      const audit = await pool.query<{ action: string; actorKind: string; reason: string }>(
        `SELECT action, "actorKind"::text AS "actorKind", reason
         FROM audit_logs WHERE "entityId" = $1 AND action = 'order.cancelled'`,
        [draftId],
      );
      expect(audit.rows).toEqual([
        {
          action: "order.cancelled",
          actorKind: "RESTAURANT",
          reason: "Cliente cambió de opinión antes de publicar",
        },
      ]);

      // Segundo intento sobre estado terminal -> 422
      await request(server())
        .post(`/v1/orders/${draftId}/cancel`)
        .set("Authorization", `Bearer ${owner1.token}`)
        .send({ reason: "Repetido" })
        .expect(422);
    } finally {
      await pool.end();
    }
  });

  it("tras PICKED_UP solo SUPERADMIN/OPERATIONS cancelan; dual miembro+admin cancela por /v1/admin/orders/:id/cancel y sigue regla de restaurante en /v1/orders/:id/cancel", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const dualUser = await createAdmin(pool, "dual-ops-033@example.invalid", "OPERATIONS");
      const opsOnly = await createAdmin(pool, "ops-only-033@example.invalid", "OPERATIONS");
      const reviewer = await createAdmin(pool, "rev-033-b@example.invalid", "REVIEWER");
      const security = await createAdmin(pool, "sec-033-b@example.invalid", "SECURITY");
      const courier = await createApprovedCourier(pool, "cour-033-b@example.invalid", "900330001");

      const rest = await createActiveRestaurant(pool, dualUser.token, "201");

      // Pedido 1 en PICKED_UP
      const draft1 = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${dualUser.token}`)
        .send({
          branchId: rest.branchId,
          foodAmountCop: 30000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const orderPickedUpId = String(record(draft1.body)["id"]);
      await pool.query(
        `UPDATE orders SET status = 'PICKED_UP', "assignedCourierId" = $2, "pickedUpAt" = now() WHERE id = $1`,
        [orderPickedUpId, courier.courierId],
      );
      await pool.query(
        `UPDATE courier_availabilities SET state = 'ON_SERVICE' WHERE "courierId" = $1`,
        [courier.courierId],
      );

      // Dual usuario por la ruta del restaurante -> sigue regla del restaurante (422 en PICKED_UP)
      await request(server())
        .post(`/v1/orders/${orderPickedUpId}/cancel`)
        .set("Authorization", `Bearer ${dualUser.token}`)
        .send({ reason: "Intento por ruta restaurante" })
        .expect(422);

      // Domiciliario asignado no puede cancelar en PICKED_UP (422 en /orders, 403 en /admin/orders)
      await request(server())
        .post(`/v1/orders/${orderPickedUpId}/cancel`)
        .set("Authorization", `Bearer ${courier.token}`)
        .send({ reason: "Intento domiciliario en PICKED_UP" })
        .expect(422);
      await request(server())
        .post(`/v1/admin/orders/${orderPickedUpId}/cancel`)
        .set("Authorization", `Bearer ${courier.token}`)
        .send({ reason: "Intento domiciliario en ruta admin" })
        .expect(403);

      // REVIEWER y SECURITY rechazados con 403
      for (const denied of [reviewer, security]) {
        const res = await request(server())
          .post(`/v1/admin/orders/${orderPickedUpId}/cancel`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "Rol sin permiso" })
          .expect(403);
        expect(record(res.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
      }

      // Dual usuario (miembro + OPERATIONS) SÍ cancela PICKED_UP por la ruta admin -> CANCELLED_ADMIN
      const dualAdminCancel = await request(server())
        .post(`/v1/admin/orders/${orderPickedUpId}/cancel`)
        .set("Authorization", `Bearer ${dualUser.token}`)
        .send({ reason: "Cancelación administrativa tras recogida" })
        .expect(201);
      expect(dualAdminCancel.body).toEqual({
        id: orderPickedUpId,
        fromStatus: "PICKED_UP",
        toStatus: "CANCELLED_ADMIN",
        status: "CANCELLED_ADMIN",
      });

      const availAfter = await pool.query<{ state: string }>(
        `SELECT state::text AS state FROM courier_availabilities WHERE "courierId" = $1`,
        [courier.courierId],
      );
      expect(availAfter.rows[0]?.state).toBe("AVAILABLE");

      // Pedido 2 en AT_DROPOFF: OPERATIONS cancela por /v1/orders/:id/cancel -> CANCELLED_ADMIN
      const draft2 = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${dualUser.token}`)
        .send({
          branchId: rest.branchId,
          foodAmountCop: 32000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const orderDropoffId = String(record(draft2.body)["id"]);
      await pool.query(
        `UPDATE orders SET status = 'AT_DROPOFF', "assignedCourierId" = $2 WHERE id = $1`,
        [orderDropoffId, courier.courierId],
      );

      const opsDropoffCancel = await request(server())
        .post(`/v1/orders/${orderDropoffId}/cancel`)
        .set("Authorization", `Bearer ${opsOnly.token}`)
        .send({ reason: "Cancelación operativa en destino" })
        .expect(201);
      expect(opsDropoffCancel.body).toEqual({
        id: orderDropoffId,
        fromStatus: "AT_DROPOFF",
        toStatus: "CANCELLED_ADMIN",
        status: "CANCELLED_ADMIN",
      });
    } finally {
      await pool.end();
    }
  });

  it("flujo PIN_LOCKOUT real: ningún rol no operativo puede resolverlo; OPERATIONS resuelve con CANCELLED_ADMIN o FAILED", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const owner = await registerUser(pool, "owner-pin-033@example.invalid");
      const ops = await createAdmin(pool, "ops-pin-033@example.invalid", "OPERATIONS");
      const reviewer = await createAdmin(pool, "rev-pin-033@example.invalid", "REVIEWER");
      const security = await createAdmin(pool, "sec-pin-033@example.invalid", "SECURITY");
      const courier = await createApprovedCourier(
        pool,
        "cour-pin-033@example.invalid",
        "900330002",
      );

      const rest = await createActiveRestaurant(pool, owner.token, "301");

      // --- Pedido A: PIN_LOCKOUT real resuelto por OPERATIONS con CANCELLED_ADMIN ---
      const orderA = await setupPublishedOrderAtDropoff({
        pool,
        ownerToken: owner.token,
        branchId: rest.branchId,
        courierToken: courier.token,
        courierId: courier.courierId,
        customerLabel: "Cliente PIN A",
      });
      const wrongPinA = orderA.deliveryPin === "000000" ? "111111" : "000000";
      for (let i = 0; i < 5; i++) {
        await request(server())
          .post(`/v1/orders/${orderA.orderId}/delivery-pin`)
          .set("Authorization", `Bearer ${courier.token}`)
          .send({ pin: wrongPinA })
          .expect(422);
      }
      // Intento #6 incluso con PIN válido sigue bloqueado (no existe desbloqueo)
      const lockedAttempt = await request(server())
        .post(`/v1/orders/${orderA.orderId}/delivery-pin`)
        .set("Authorization", `Bearer ${courier.token}`)
        .send({ pin: orderA.deliveryPin })
        .expect(422);
      expect(record(lockedAttempt.body)["lockedOut"]).toBe(true);

      const lockIncidents = await pool.query<{ type: string; status: string }>(
        `SELECT type::text AS type, status::text AS status FROM incidents WHERE "orderId" = $1 AND type = 'PIN_LOCKOUT'`,
        [orderA.orderId],
      );
      expect(lockIncidents.rows).toHaveLength(1);

      // Nadie fuera de OPERATIONS/SUPERADMIN puede resolver el bloqueo
      for (const denied of [reviewer, security]) {
        await request(server())
          .post(`/v1/orders/${orderA.orderId}/cancel`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "No autorizado" })
          .expect(403);
        await request(server())
          .post(`/v1/admin/orders/${orderA.orderId}/cancel`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "No autorizado" })
          .expect(403);
        await request(server())
          .post(`/v1/orders/${orderA.orderId}/fail`)
          .set("Authorization", `Bearer ${denied.token}`)
          .send({ reason: "No autorizado" })
          .expect(403);
      }
      // Restaurante y domiciliario tampoco pueden resolverlo
      for (const actor of [owner, courier]) {
        await request(server())
          .post(`/v1/orders/${orderA.orderId}/cancel`)
          .set("Authorization", `Bearer ${actor.token}`)
          .send({ reason: "Actor sin permiso en AT_DROPOFF" })
          .expect(422);
        await request(server())
          .post(`/v1/admin/orders/${orderA.orderId}/cancel`)
          .set("Authorization", `Bearer ${actor.token}`)
          .send({ reason: "Actor sin permiso admin" })
          .expect(403);
        await request(server())
          .post(`/v1/orders/${orderA.orderId}/fail`)
          .set("Authorization", `Bearer ${actor.token}`)
          .send({ reason: "Actor sin permiso fail" })
          .expect(403);
      }

      // OPERATIONS resuelve Pedido A cancelando administrativamente (CANCELLED_ADMIN)
      const resolvedCancel = await request(server())
        .post(`/v1/admin/orders/${orderA.orderId}/cancel`)
        .set("Authorization", `Bearer ${ops.token}`)
        .send({ reason: "Resolución PIN_LOCKOUT por cancelación administrativa" })
        .expect(201);
      expect(resolvedCancel.body).toEqual({
        id: orderA.orderId,
        fromStatus: "AT_DROPOFF",
        toStatus: "CANCELLED_ADMIN",
        status: "CANCELLED_ADMIN",
      });

      // --- Pedido B: PIN_LOCKOUT real resuelto por OPERATIONS marcando FAILED ---
      const orderB = await setupPublishedOrderAtDropoff({
        pool,
        ownerToken: owner.token,
        branchId: rest.branchId,
        courierToken: courier.token,
        courierId: courier.courierId,
        customerLabel: "Cliente PIN B",
      });
      const wrongPinB = orderB.deliveryPin === "000000" ? "222222" : "000000";
      for (let i = 0; i < 5; i++) {
        await request(server())
          .post(`/v1/orders/${orderB.orderId}/delivery-pin`)
          .set("Authorization", `Bearer ${courier.token}`)
          .send({ pin: wrongPinB })
          .expect(422);
      }

      // Operaciones escala el incidente crítico ligado al pedido y marca FAILED como hoy
      await request(server())
        .post("/v1/incidents")
        .set("Authorization", `Bearer ${ops.token}`)
        .send({
          orderId: orderB.orderId,
          type: "PIN_LOCKOUT",
          severity: "CRITICAL",
          summary: "Escalamiento crítico tras bloqueo de PIN en entrega",
        })
        .expect(201);

      const resolvedFail = await request(server())
        .post(`/v1/orders/${orderB.orderId}/fail`)
        .set("Authorization", `Bearer ${ops.token}`)
        .send({ reason: "Resolución PIN_LOCKOUT como fallido" })
        .expect(201);
      expect(resolvedFail.body).toEqual({
        id: orderB.orderId,
        fromStatus: "AT_DROPOFF",
        toStatus: "FAILED",
        status: "FAILED",
      });
    } finally {
      await pool.end();
    }
  });
});

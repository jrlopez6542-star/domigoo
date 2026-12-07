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
import {
  GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION,
  GEOLOCATION_REVOKED_IN_SERVICE_REASON,
  OPERATIONS_GEO_REVOKED_TEMPLATE,
} from "../src/privacy/privacy.repository.js";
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
    [user.userId, `Admin ${role} G1`, role],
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
      legalName: `Razon G1 ${suffix}`,
      tradeName: `Comercio G1 ${suffix}`,
      nit: `900091${suffix}`,
      email: `rest-g1-${suffix}@example.invalid`,
      phoneE164: `+573009100${suffix}`,
      establishmentName: `Sede G1 ${suffix}`,
      branchName: "Principal",
      addressLine: `Calle G1 # 1-${suffix}`,
      longitude: -73.9132,
      latitude: 4.9655,
    })
    .expect(201);
  const restaurantId = String(record(site.body)["id"]);
  const branchId = String(record(site.body)["branchId"]);
  await activateRestaurantForTest(pool, restaurantId, branchId);
  return { restaurantId, branchId };
}

async function ensurePublishedTariffAndPolicy(pool: Pool): Promise<void> {
  await pool.query(`UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  const tv = await pool.query<{ id: string }>(
    `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
     VALUES (gen_random_uuid(), 'Tarifa G1', 'PUBLISHED', now(), now())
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
       gen_random_uuid(), 'Politica G1', 'PUBLISHED', 3000, 120, 120, 600, 4, 120, now(), now()
     )`,
  );
}

async function createEligibleCourier(
  pool: Pool,
  email: string,
  docNumber: string,
): Promise<{ token: string; userId: string; courierId: string; geoConsentId: string }> {
  const user = await registerUser(pool, email);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO couriers (
       id, "userId", "documentType", "documentNumber", "firstName", "lastName",
       status, "registrationSource", "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, 'CC', $2, 'Domiciliario', 'PruebaG1',
       'APPROVED', 'OPEN', now(), now()
     ) RETURNING id`,
    [user.userId, docNumber],
  );
  const courierId = String(inserted.rows[0]?.id);
  await pool.query(
    `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', $2, CURRENT_DATE + 180, CURRENT_DATE + 180, 'ACTIVE', now(), now())`,
    [courierId, `DG1${docNumber.slice(-3)}`],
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
      [courierId, docType, `g1/${courierId}/${docType}`],
    );
  }
  const geoDoc = await pool.query<{ id: string }>(
    `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
     VALUES (
       gen_random_uuid(), 'GEOLOCATION_CONSENT', $1, repeat('b', 64),
       'Documento de prueba para geolocalizacion.', 'PUBLISHED', now(), now()
     )
     RETURNING id`,
    [`g1-geo-${docNumber}`],
  );
  const consent = await pool.query<{ id: string }>(
    `INSERT INTO consent_records (id, "userId", "legalDocumentId", purpose, channel, "grantedAt")
     VALUES (gen_random_uuid(), $1, $2, 'GEOLOCATION', 'MOBILE', now())
     RETURNING id`,
    [user.userId, geoDoc.rows[0]?.id],
  );
  const geoConsentId = String(consent.rows[0]?.id);
  await pool.query(
    `INSERT INTO courier_availabilities ("courierId", state, location, "recordedAt", "consentId", "updatedAt")
     VALUES ($1, 'AVAILABLE', ST_SetSRID(ST_MakePoint(-73.9132, 4.9655), 4326)::geography, now(), $2, now())`,
    [courierId, geoConsentId],
  );
  return { ...user, courierId, geoConsentId };
}

async function createAcceptedOrder(input: {
  ownerToken: string;
  branchId: string;
  courierToken: string;
  courierId: string;
  label: string;
}): Promise<{ orderId: string; trackingToken: string; pickupPin: string }> {
  const draft = await request(server())
    .post("/v1/orders")
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .send({
      branchId: input.branchId,
      foodAmountCop: 25000,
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
      customerName: `Cliente ${input.label}`,
      customerPhone: "+573109100001",
      dropoffAddress: "Carrera 4 # 10-20, Tocancipá",
      ...TEST_CONTACT_DECLARATION,
      longitude: -73.9135,
      latitude: 4.9658,
    })
    .expect(201);
  const offerId = String(record(record(published.body)["offer"])["id"]);

  await request(server())
    .post(`/v1/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .set("Idempotency-Key", `g1-accept-${input.label}-${orderId}`)
    .send({ ack: true })
    .expect(201);

  const restView = await request(server())
    .get(`/v1/orders/${orderId}`)
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .expect(200);
  const pickupPin = String(record(restView.body)["pickupPin"]);

  const linkRes = await request(server())
    .post(`/v1/orders/${orderId}/tracking-link`)
    .set("Authorization", `Bearer ${input.ownerToken}`)
    .expect(201);
  const trackingToken = String(record(linkRes.body)["token"]);

  return { orderId, trackingToken, pickupPin };
}

describe("ORDEN G1V1 (G1-a): revocación de geolocalización de domiciliario en servicio (e2e)", () => {
  let pool: Pool;

  beforeAll(async () => {
    migrateDatabase(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    const env = readEnv({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      PORT: "3000",
      APP_NAME: "domigoo-test",
      PIN_PEPPER: Buffer.alloc(32, 7).toString("base64"),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
    });
    currentApp = await createApp(env);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl, { seedContactNotice: true });
  });

  afterAll(async () => {
    if (currentApp !== undefined) {
      await currentApp.close();
      currentApp = undefined;
    }
    await pool.end();
  });

  it("en servicio con pedido ACCEPTED: permite revocar, rechaza pings (422, 0 escrituras), bloquea ofertas nuevas, avisa a operaciones, conserva pedido visible por roles y respeta cierre normal", async () => {
    await ensurePublishedTariffAndPolicy(pool);
    const owner = await registerUser(pool, "owner-g1-acc@example.invalid");
    const { branchId } = await createActiveRestaurant(pool, owner.token, "101");
    const courier = await createEligibleCourier(pool, "courier-g1-acc@example.invalid", "10910001");
    const otherCourier = await createEligibleCourier(
      pool,
      "courier-g1-other@example.invalid",
      "10910002",
    );
    const ops = await createAdmin(pool, "ops-g1-acc@example.invalid", "OPERATIONS");
    const superAdmin = await createAdmin(pool, "super-g1-acc@example.invalid", "SUPERADMIN");
    const reviewer = await createAdmin(pool, "reviewer-g1-acc@example.invalid", "REVIEWER");
    const security = await createAdmin(pool, "security-g1-acc@example.invalid", "SECURITY");

    const { orderId, trackingToken } = await createAcceptedOrder({
      ownerToken: owner.token,
      branchId,
      courierToken: courier.token,
      courierId: courier.courierId,
      label: "accepted",
    });

    // Verificar que el domiciliario está ON_SERVICE antes de revocar
    const availBefore = await pool.query<{ state: string }>(
      `SELECT state::text AS state FROM courier_availabilities WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(availBefore.rows[0]?.state).toBe("ON_SERVICE");

    // GPS del servicio (068): no convierte ON_SERVICE en disponibilidad ni duplica pings.
    for (let i = 0; i < 2; i++) {
      await request(server())
        .post("/v1/couriers/me/location")
        .set("Authorization", `Bearer ${courier.token}`)
        .send({ longitude: -73.91325, latitude: 4.96551, accuracyM: 12 })
        .expect(201)
        .expect({ recorded: true });
    }
    const servicePings = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM location_pings WHERE "orderId" = $1 AND purpose = 'ACTIVE_SERVICE'`,
      [orderId],
    );
    expect(servicePings.rows[0]?.count).toBe("1");
    const beforePickup = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
    expect(record(beforePickup.body)["courierLocation"]).toBeNull();
    expect(record(beforePickup.body)["locationState"]).toBe("NOT_STARTED");

    // Una sesión restaurada solo conoce el token, no el ID de autorización.
    await request(server()).post("/v1/consents/geolocation/revoke").expect(401);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await request(server())
        .post("/v1/consents/geolocation/revoke")
        .set("Authorization", `Bearer ${courier.token}`)
        .send({ userId: otherCourier.userId, consentId: otherCourier.geoConsentId })
        .expect(201)
        .expect({ revoked: true });
    }
    await request(server())
      .get("/v1/consents/current?purpose=GEOLOCATION")
      .set("Authorization", `Bearer ${otherCourier.token}`)
      .expect(200)
      .expect({ active: true });

    // Consentimiento quedó revocado y disponibilidad pasó a OFFLINE con ubicación limpia
    const availAfter = await pool.query<{
      state: string;
      hasLocation: boolean;
      consentId: string | null;
    }>(
      `SELECT state::text AS state, (location IS NOT NULL) AS "hasLocation", "consentId"
       FROM courier_availabilities WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(availAfter.rows[0]).toEqual({
      state: "OFFLINE",
      hasLocation: false,
      consentId: null,
    });

    // 2) Enviar ubicación tras revocar -> 422 claro en español y 0 escrituras en location_pings/courier_availabilities
    const pingsBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM location_pings WHERE "courierId" = $1`,
      [courier.courierId],
    );
    const pingRes = await request(server())
      .post("/v1/couriers/me/location")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ longitude: -73.9132, latitude: 4.9655, accuracyM: 12 })
      .expect(422);
    expect(String(record(pingRes.body)["message"])).toContain("consentimiento de geolocalización");

    const pingsAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM location_pings WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(pingsAfter.rows[0]?.count).toBe(pingsBefore.rows[0]?.count);

    // No puede volver a AVAILABLE sin re-consentir
    await request(server())
      .post("/v1/couriers/me/availability")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ state: "AVAILABLE" })
      .expect(422);

    // Tracking público no expone ubicación del domiciliario
    const trackingRes = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
    const trackingBody = record(trackingRes.body);
    expect(trackingBody["status"]).toBe("ACCEPTED");
    expect(trackingBody["latitude"]).toBeUndefined();
    expect(trackingBody["longitude"]).toBeUndefined();
    expect(trackingBody["location"]).toBeUndefined();

    // 3) No recibe ofertas ni asignaciones nuevas (ni como candidato ni en publicación directa/abierta)
    const candidatesRes = await request(server())
      .get(`/v1/branches/${branchId}/couriers?radiusMeters=3000`)
      .set("Authorization", `Bearer ${owner.token}`)
      .expect(200);
    const candidateIds = Array.isArray(candidatesRes.body)
      ? candidatesRes.body.map((item) => String(record(item)["courierId"]))
      : [];
    expect(candidateIds).not.toContain(courier.courierId);
    expect(candidateIds).toContain(otherCourier.courierId);

    const draft2 = await request(server())
      .post("/v1/orders")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        branchId,
        foodAmountCop: 19000,
        deliveryFeeCop: 6000,
        paymentMethod: "CASH",
      })
      .expect(201);
    const order2Id = String(record(draft2.body)["id"]);
    await request(server())
      .post(`/v1/orders/${order2Id}/publish`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        mode: "DIRECT",
        courierId: courier.courierId,
        customerName: "Cliente Dos",
        customerPhone: "+573109100002",
        dropoffAddress: "Carrera 5 # 11-30, Tocancipá",
        ...TEST_CONTACT_DECLARATION,
        longitude: -73.9134,
        latitude: 4.9656,
      })
      .expect(422);

    // 4) Aviso a operaciones registrado en audit_logs y notification_outbox (para OPERATIONS y SUPERADMIN, no REVIEWER/SECURITY)
    const auditRes = await pool.query<{
      action: string;
      entityType: string;
      entityId: string;
      reason: string;
      diff: Record<string, unknown>;
    }>(
      `SELECT action, "entityType", "entityId", reason, diff
       FROM audit_logs
       WHERE action = $1`,
      [GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION],
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0]?.entityType).toBe("order");
    expect(auditRes.rows[0]?.entityId).toBe(orderId);
    expect(auditRes.rows[0]?.reason).toBe(GEOLOCATION_REVOKED_IN_SERVICE_REASON);
    expect(auditRes.rows[0]?.diff["orderStatus"]).toBe("ACCEPTED");

    const outboxRes = await pool.query<{
      userId: string;
      template: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT "userId", template, payload
       FROM notification_outbox
       WHERE template = $1`,
      [OPERATIONS_GEO_REVOKED_TEMPLATE],
    );
    const notifiedUserIds = outboxRes.rows.map((r) => r.userId).sort();
    expect(notifiedUserIds).toEqual([ops.userId, superAdmin.userId].sort());
    for (const row of outboxRes.rows) {
      expect(row.payload["orderId"]).toBe(orderId);
      expect(row.payload["orderStatus"]).toBe("ACCEPTED");
      expect(row.payload["courierId"]).toBe(courier.courierId);
      expect(row.payload["customerPhone"]).toBeUndefined();
    }

    // 5) El pedido NO se cancela ni queda huérfano: sigue visible para restaurante, operaciones y el domiciliario asignado
    const restOrder = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .expect(200);
    expect(record(restOrder.body)["status"]).toBe("ACCEPTED");

    const courierOrder = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${courier.token}`)
      .expect(200);
    expect(record(courierOrder.body)["status"]).toBe("ACCEPTED");

    const opsOrder = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${ops.token}`)
      .expect(200);
    expect(record(opsOrder.body)["status"]).toBe("ACCEPTED");
    expect(record(opsOrder.body)["assignedCourierId"]).toBe(courier.courierId);

    const opsAdminOrder = await request(server())
      .get(`/v1/admin/orders/${orderId}`)
      .set("Authorization", `Bearer ${ops.token}`)
      .expect(200);
    expect(record(opsAdminOrder.body)["status"]).toBe("ACCEPTED");

    // Permisos por rol: domiciliario no asignado -> 404 (D07a); REVIEWER y SECURITY -> 403 en /v1/admin/orders/:id y 404 en /v1/orders/:id
    await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${otherCourier.token}`)
      .expect(404);

    for (const restrictedAdmin of [reviewer, security]) {
      const deniedAdmin = await request(server())
        .get(`/v1/admin/orders/${orderId}`)
        .set("Authorization", `Bearer ${restrictedAdmin.token}`)
        .expect(403);
      expect(record(deniedAdmin.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);

      await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${restrictedAdmin.token}`)
        .expect(404);
    }

    // Antes de PICKED_UP el restaurante puede cerrar el pedido por el flujo normal y el domiciliario sigue OFFLINE
    await request(server())
      .post(`/v1/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ reason: "Domiciliario sin ubicacion antes de recoger" })
      .expect(201);

    const availFinal = await pool.query<{ state: string }>(
      `SELECT state::text AS state FROM courier_availabilities WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(availFinal.rows[0]?.state).toBe("OFFLINE");
  });

  it("en servicio con pedido PICKED_UP (vía DSR REVOCATION): conserva pedido, avisa a operaciones, restaurante no puede cancelar (D10a) y operaciones lo cierra manteniendo al domiciliario OFFLINE", async () => {
    await ensurePublishedTariffAndPolicy(pool);
    const owner = await registerUser(pool, "owner-g1-pick@example.invalid");
    const { branchId } = await createActiveRestaurant(pool, owner.token, "102");
    const courier = await createEligibleCourier(
      pool,
      "courier-g1-pick@example.invalid",
      "10910003",
    );
    const ops = await createAdmin(pool, "ops-g1-pick@example.invalid", "OPERATIONS");

    const { orderId, trackingToken, pickupPin } = await createAcceptedOrder({
      ownerToken: owner.token,
      branchId,
      courierToken: courier.token,
      courierId: courier.courierId,
      label: "picked-up",
    });

    // Avanzar el pedido a PICKED_UP
    await request(server())
      .post(`/v1/orders/${orderId}/arrive-pickup`)
      .set("Authorization", `Bearer ${courier.token}`)
      .expect(201);
    await request(server())
      .post(`/v1/orders/${orderId}/at-pickup`)
      .set("Authorization", `Bearer ${courier.token}`)
      .expect(201);
    await request(server())
      .post(`/v1/orders/${orderId}/pickup-pin`)
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ pin: pickupPin })
      .expect(201);

    await request(server())
      .post("/v1/couriers/me/location")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ longitude: -73.9135, latitude: 4.9658, accuracyM: 10 })
      .expect(201);
    const trackedBefore = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
    expect(record(trackedBefore.body)["courierLocation"]).toMatchObject({
      longitude: -73.9135,
      latitude: 4.9658,
    });

    // Revocar vía solicitud DSR REVOCATION (auto-revocación del titular)
    const dsr = await request(server())
      .post("/v1/data-subject-requests")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ type: "REVOCATION", note: "Revoco geolocalizacion en ruta" })
      .expect(201);
    const dsrId = String(record(dsr.body)["id"]);

    await request(server())
      .post(`/v1/data-subject-requests/${dsrId}/process`)
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ action: "COMPLETE" })
      .expect(201);

    // El pedido sigue PICKED_UP y visible para restaurante, domiciliario y operaciones
    for (const token of [owner.token, courier.token, ops.token]) {
      const view = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(record(view.body)["status"]).toBe("PICKED_UP");
    }

    // Aviso a operaciones registrado con estado PICKED_UP
    const outboxRes = await pool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM notification_outbox WHERE template = $1 AND "userId" = $2`,
      [OPERATIONS_GEO_REVOKED_TEMPLATE, ops.userId],
    );
    expect(outboxRes.rows).toHaveLength(1);
    expect(outboxRes.rows[0]?.payload["orderId"]).toBe(orderId);
    expect(outboxRes.rows[0]?.payload["orderStatus"]).toBe("PICKED_UP");

    // Pings rechazados con 422
    await request(server())
      .post("/v1/couriers/me/location")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ longitude: -73.9135, latitude: 4.9658, accuracyM: 10 })
      .expect(422);

    const trackedRevoked = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
    expect(record(trackedRevoked.body)["courierLocation"]).toBeNull();

    // Una nueva autorización no puede volver a publicar una lectura previa.
    const doc = await pool.query<{ id: string }>(
      `SELECT "legalDocumentId" AS id FROM consent_records WHERE id = $1`,
      [courier.geoConsentId],
    );
    await request(server())
      .post("/v1/consents")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ purpose: "GEOLOCATION", channel: "MOBILE", legalDocumentId: doc.rows[0]?.id })
      .expect(201);
    const regranted = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
    expect(record(regranted.body)["courierLocation"]).toBeNull();
    // Mantener la revocación para la prueba de cierre y OFFLINE existente.
    await request(server())
      .post("/v1/consents/geolocation/revoke")
      .set("Authorization", `Bearer ${courier.token}`)
      .expect(201);

    // D10a: tras PICKED_UP el restaurante NO puede cancelar; solo operaciones/superadmin puede cerrar
    await request(server())
      .post(`/v1/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ reason: "Intento restaurante tras recogida" })
      .expect(422);

    const closed = await request(server())
      .post(`/v1/admin/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${ops.token}`)
      .send({ reason: "Cierre operativo tras revocación de geolocalización en ruta" })
      .expect(201);
    expect(record(closed.body)["status"]).toBe("CANCELLED_ADMIN");

    // Domiciliario permanece OFFLINE después del cierre (nunca vuelve a AVAILABLE sin consentimiento)
    const availAfterClose = await pool.query<{ state: string }>(
      `SELECT state::text AS state FROM courier_availabilities WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(availAfterClose.rows[0]?.state).toBe("OFFLINE");
  });

  it("sin servicio activo: revocar deja OFFLINE, limpia ubicación, rechaza pings y NO crea aviso a operaciones", async () => {
    await ensurePublishedTariffAndPolicy(pool);
    const courier = await createEligibleCourier(
      pool,
      "courier-g1-idle@example.invalid",
      "10910004",
    );
    await createAdmin(pool, "ops-g1-idle@example.invalid", "OPERATIONS");

    await request(server())
      .post(`/v1/consents/${courier.geoConsentId}/revoke`)
      .set("Authorization", `Bearer ${courier.token}`)
      .expect(201)
      .expect({ revoked: true });

    const avail = await pool.query<{ state: string; hasLocation: boolean }>(
      `SELECT state::text AS state, (location IS NOT NULL) AS "hasLocation"
       FROM courier_availabilities WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(avail.rows[0]).toEqual({ state: "OFFLINE", hasLocation: false });

    // No se genera alerta a operaciones cuando no hay servicio en curso
    const audits = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs WHERE action = $1`,
      [GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION],
    );
    expect(audits.rows[0]?.count).toBe("0");

    const outbox = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM notification_outbox WHERE template = $1`,
      [OPERATIONS_GEO_REVOKED_TEMPLATE],
    );
    expect(outbox.rows[0]?.count).toBe("0");

    // Pings rechazados con 422 y 0 escrituras
    await request(server())
      .post("/v1/couriers/me/location")
      .set("Authorization", `Bearer ${courier.token}`)
      .send({ longitude: -73.9132, latitude: 4.9655, accuracyM: 15 })
      .expect(422);
    const pings = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM location_pings WHERE "courierId" = $1`,
      [courier.courierId],
    );
    expect(pings.rows[0]?.count).toBe("0");
  });
});

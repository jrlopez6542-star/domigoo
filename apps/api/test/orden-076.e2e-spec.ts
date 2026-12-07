import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { ExpirationRepository } from "../src/orders/expiration.repository.js";
import { activateRestaurantForTest } from "./activate-restaurant.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase, TEST_CONTACT_DECLARATION } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-076";

const BRANCH_LON = -73.9132;
const BRANCH_LAT = 4.9655;
const COURIER_5800M_LAT = 5.0176; // ~5.8 km: fuera de oleada 1 (5000 m), dentro de oleada 2 (6500 m)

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

function sessionCookie(headers: Record<string, unknown>): string {
  const raw = headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const first = list.find((c): c is string => typeof c === "string");
  if (first === undefined) {
    throw new Error("Falta Set-Cookie de sesión");
  }
  return first.split(";")[0] ?? first;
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

async function registerUser(
  email: string,
  client: "ADMIN" | "WEB" | "MOBILE",
): Promise<{ userId: string; cookie?: string; token?: string }> {
  const res = await request(server())
    .post("/v1/auth/register")
    .send({
      email,
      password,
      client,
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  const body = record(res.body);
  if (client === "MOBILE") {
    return { userId: String(body["id"]), token: String(body["token"]) };
  }
  return { userId: String(body["id"]), cookie: sessionCookie(res.headers) };
}

async function registerAdmin(
  pool: Pool,
  email: string,
  role: "SUPERADMIN" | "OPERATIONS" | "REVIEWER" | "SECURITY",
): Promise<{ userId: string; cookie: string }> {
  const reg = await registerUser(email, "ADMIN");
  await pool.query(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, now(), now())`,
    [reg.userId, `Admin ${role} 076`, role],
  );
  return { userId: reg.userId, cookie: reg.cookie ?? "" };
}

async function seedInfra(pool: Pool): Promise<{
  ownerUserId: string;
  ownerCookie: string;
  managerUserId: string;
  inactiveMemberUserId: string;
  restaurantId: string;
  branchId: string;
}> {
  await pool.query(`UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  const tv = await pool.query<{ id: string }>(
    `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
     VALUES (gen_random_uuid(), 'Tarifa 076', 'PUBLISHED', now(), now())
     RETURNING id`,
  );
  await pool.query(
    `INSERT INTO tariff_rules (
       id, "versionId", "zoneId", "baseFeeCop", "perKmCop", "minimumFeeCop",
       "nightMultiplierBps", "nightStartsMinute", "nightEndsMinute"
     ) VALUES (gen_random_uuid(), $1, NULL, 5500, 0, 0, 10000, 0, 0)`,
    [tv.rows[0]?.id],
  );
  await pool.query(`UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  await pool.query(
    `INSERT INTO operations_policies (
       id, name, status, "offerRadiusMeters", "radiusGrowthMeters", "maxRadiusMeters",
       "waveIntervalSeconds", "directOfferTtlSeconds", "openOfferTtlSeconds",
       "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds", "publishedAt", "createdAt"
     ) VALUES (
       gen_random_uuid(), 'Politica 076', 'PUBLISHED', 5000, 1500, 8000,
       180, 180, 180, 900, 5, 300, now(), now()
     )`,
  );

  const owner = await registerUser("owner-076@example.invalid", "WEB");
  const ownerCookie = owner.cookie ?? "";
  const site = await request(server())
    .post("/v1/restaurants")
    .set("Cookie", ownerCookie)
    .send({
      legalName: "Restaurante 076 SAS",
      tradeName: "Comercio 076",
      nit: "9000760011",
      email: "local-076@example.invalid",
      phoneE164: "+573001110761",
      establishmentName: "Sede 076",
      branchName: "Principal",
      addressLine: "Calle 76 # 5-10, Tocancipá",
      longitude: BRANCH_LON,
      latitude: BRANCH_LAT,
    })
    .expect(201);
  const restaurantId = String(record(site.body)["id"]);
  const branchId = String(record(site.body)["branchId"]);
  await activateRestaurantForTest(pool, restaurantId, branchId);

  // Segundo miembro ACTIVE y un miembro REVOKED para verificar alcance exacto de ORDER_CANCELLED
  const extraUsers = await pool.query<{ id: string; email: string }>(
    `INSERT INTO users (id, email, status, "createdAt", "updatedAt")
     VALUES
       (gen_random_uuid(), 'manager-076@example.invalid', 'ACTIVE', now(), now()),
       (gen_random_uuid(), 'inactive-076@example.invalid', 'ACTIVE', now(), now())
     RETURNING id, email`,
  );
  const managerUserId = String(
    extraUsers.rows.find((r) => r.email === "manager-076@example.invalid")?.id,
  );
  const inactiveMemberUserId = String(
    extraUsers.rows.find((r) => r.email === "inactive-076@example.invalid")?.id,
  );
  await pool.query(
    `INSERT INTO restaurant_memberships (id, "restaurantId", "userId", role, status, "createdAt", "updatedAt")
     VALUES
       (gen_random_uuid(), $1, $2, 'MANAGER', 'ACTIVE', now(), now()),
       (gen_random_uuid(), $1, $3, 'OPERATOR', 'REVOKED', now(), now())`,
    [restaurantId, managerUserId, inactiveMemberUserId],
  );

  const plan = await pool.query<{ id: string }>(
    `INSERT INTO subscription_plans (
       id, code, name, "priceCop", "periodDays", "trialDays", "maxBranches", "maxConcurrentOrders"
     ) VALUES (gen_random_uuid(), 'PLAN_076', 'Plan 076', 0, 30, 15, 2, 10)
     ON CONFLICT (code) DO UPDATE SET active = true
     RETURNING id`,
  );
  await pool.query(
    `UPDATE restaurant_subscriptions SET "isCurrent" = false WHERE "restaurantId" = $1`,
    [restaurantId],
  );
  await pool.query(
    `INSERT INTO restaurant_subscriptions (
       id, "restaurantId", "planId", "priceCop", status, "isCurrent", "periodStartsAt", "periodEndsAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, $2, 0, 'ACTIVE', true, now() - interval '1 day', now() + interval '29 days', now()
     )`,
    [restaurantId, plan.rows[0]?.id],
  );

  return {
    ownerUserId: owner.userId,
    ownerCookie,
    managerUserId,
    inactiveMemberUserId,
    restaurantId,
    branchId,
  };
}

async function seedApprovedCourier(
  pool: Pool,
  suffix: string,
  coords?: { lon: number; lat: number },
): Promise<{ courierId: string; userId: string; courierToken: string }> {
  const reg = await registerUser(`courier-${suffix}-076@example.invalid`, "MOBILE");
  const cRes = await pool.query<{ id: string }>(
    `INSERT INTO couriers (
       id, "userId", "documentType", "documentNumber", "firstName", "lastName",
       status, "registrationSource", "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, 'CC', $2, $3, 'Confidencial', 'APPROVED', 'OPEN', now(), now()
     ) RETURNING id`,
    [reg.userId, `80076${suffix}`, `Carlos${suffix}`],
  );
  const courierId = String(cRes.rows[0]?.id);
  await pool.query(
    `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', $2, CURRENT_DATE + 180, CURRENT_DATE + 180, 'ACTIVE', now(), now())`,
    [courierId, `D76${suffix}`],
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
      [courierId, docType, `d076/${courierId}/${docType}`],
    );
  }
  const geoDoc = await pool.query<{ id: string }>(
    `INSERT INTO legal_documents (id, kind, version, "contentHash", "publishedAt")
     VALUES (gen_random_uuid(), 'GEOLOCATION_CONSENT', $1, repeat('b', 64), now())
     RETURNING id`,
    [`076-geo-${suffix}`],
  );
  const consent = await pool.query<{ id: string }>(
    `INSERT INTO consent_records (id, "userId", "legalDocumentId", purpose, channel, "grantedAt")
     VALUES (gen_random_uuid(), $1, $2, 'GEOLOCATION', 'MOBILE', now())
     RETURNING id`,
    [reg.userId, geoDoc.rows[0]?.id],
  );
  const lon = coords?.lon ?? -73.9135;
  const lat = coords?.lat ?? 4.9658;
  await pool.query(
    `INSERT INTO courier_availabilities (
       "courierId", state, location, "recordedAt", "consentId", "updatedAt"
     ) VALUES (
       $1, 'AVAILABLE', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, now(), $4, now()
     )`,
    [courierId, lon, lat, consent.rows[0]?.id],
  );

  return { courierId, userId: reg.userId, courierToken: reg.token ?? "" };
}

async function createDirectOffer(input: {
  ownerCookie: string;
  branchId: string;
  courierId: string;
}): Promise<{ orderId: string; offerId: string }> {
  const draft = await request(server())
    .post("/v1/orders")
    .set("Cookie", input.ownerCookie)
    .send({
      branchId: input.branchId,
      foodAmountCop: 29000,
      deliveryFeeCop: 5500,
      paymentMethod: "CASH",
    })
    .expect(201);
  const orderId = String(record(draft.body)["id"]);

  const pub = await request(server())
    .post(`/v1/orders/${orderId}/publish`)
    .set("Cookie", input.ownerCookie)
    .send({
      mode: "DIRECT",
      courierId: input.courierId,
      customerName: "Cliente 076",
      customerPhone: "+573001110799",
      dropoffAddress: "Carrera 7 # 10-76, Tocancipá",
      ...TEST_CONTACT_DECLARATION,
      longitude: -73.92,
      latitude: 4.97,
    })
    .expect(201);
  const offerId = String(record(record(pub.body)["offer"])["id"]);
  return { orderId, offerId };
}

async function createOrderAtPickup(input: {
  ownerCookie: string;
  branchId: string;
  courierId: string;
  courierToken: string;
  idemKey: string;
}): Promise<{ orderId: string; trackingToken: string; pickupPin: string }> {
  const { orderId, offerId } = await createDirectOffer({
    ownerCookie: input.ownerCookie,
    branchId: input.branchId,
    courierId: input.courierId,
  });

  await request(server())
    .post(`/v1/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .set("Idempotency-Key", input.idemKey)
    .send({ ack: true })
    .expect(201);

  await request(server())
    .post(`/v1/orders/${orderId}/arrive-pickup`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .expect(201);

  await request(server())
    .post(`/v1/orders/${orderId}/at-pickup`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .expect(201);

  const linkRes = await request(server())
    .post(`/v1/orders/${orderId}/tracking-link`)
    .set("Cookie", input.ownerCookie)
    .expect(201);
  const trackingToken = String(record(linkRes.body)["token"]);

  const orderView = await request(server())
    .get(`/v1/orders/${orderId}`)
    .set("Cookie", input.ownerCookie)
    .expect(200);
  const pickupPin = String(record(orderView.body)["pickupPin"]);

  return { orderId, trackingToken, pickupPin };
}

/** Espera hasta que PostgreSQL reporte al menos una sesión esperando en `Lock`. */
async function waitForBlockedBackend(pool: Pool, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM pg_stat_activity
       WHERE datname = current_database()
         AND wait_event_type = 'Lock'
         AND state = 'active'`,
    );
    if (Number(res.rows[0]?.count ?? "0") >= 1) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    "No se observó contención de cerrojo en pg_stat_activity dentro del tiempo límite",
  );
}

describe("ORDEN 076 — D01c: avisos, motivo seguro, cerrojos y carreras en PostGIS", () => {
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

  it("1) encola ORDER_CANCELLED para miembros ACTIVE del restaurante y el courier, expone cancelReasonCode seguro y oculta courierFirstName en tracking", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerAdmin(pool, "ops-076-1@example.invalid", "OPERATIONS");
      const infra = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "01");

      const { orderId, trackingToken } = await createOrderAtPickup({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "076-accept-1",
      });

      const internalReason = "Sanción interna reservada por queja confidencial";
      await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: internalReason })
        .expect(201);

      // 1. Notificaciones ORDER_CANCELLED: owner + manager ACTIVE + courier (NO el miembro REVOKED)
      const outbox = await pool.query<{
        userId: string;
        template: string;
        status: string;
        payload: Record<string, unknown>;
      }>(
        `SELECT "userId", template, status::text AS status, payload
         FROM notification_outbox
         WHERE template = 'ORDER_CANCELLED'
         ORDER BY "userId" ASC`,
      );
      const expectedRecipients = [infra.ownerUserId, infra.managerUserId, courier.userId].sort();
      expect(outbox.rows.map((r) => r.userId)).toEqual(expectedRecipients);
      expect(outbox.rows.map((r) => r.userId)).not.toContain(infra.inactiveMemberUserId);
      for (const row of outbox.rows) {
        expect(row.status).toBe("PENDING");
        expect(row.payload).toEqual({
          orderId,
          status: "CANCELLED_ADMIN",
          reason: "COURIER_UNAVAILABLE",
        });
        const serialized = JSON.stringify(row.payload).toLowerCase();
        expect(serialized).not.toContain("suspend");
        expect(serialized).not.toContain("sanción");
        expect(serialized).not.toContain("carlos01");
        expect(serialized).not.toContain("cliente 076");
        expect(serialized).not.toContain("+573001110799");
      }

      // 2. Auditoría del courier incluye notificationsQueued
      const courierAudit = await pool.query<{ diff: Record<string, unknown> }>(
        `SELECT diff FROM audit_logs
         WHERE action = 'courier.suspended' AND "entityId" = $1
         ORDER BY "createdAt" DESC LIMIT 1`,
        [courier.courierId],
      );
      expect(courierAudit.rows[0]?.diff["ordersCancelled"]).toBe(1);
      expect(courierAudit.rows[0]?.diff["notificationsQueued"]).toBe(3);

      // 3. Vistas del restaurante: cancelReasonCode = COURIER_UNAVAILABLE, cero palabra suspendido ni motivo interno
      const detailRes = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Cookie", infra.ownerCookie)
        .expect(200);
      const detailBody = record(detailRes.body);
      expect(detailBody["status"]).toBe("CANCELLED_ADMIN");
      expect(detailBody["cancelReasonCode"]).toBe("COURIER_UNAVAILABLE");
      expect(JSON.stringify(detailBody).toLowerCase()).not.toContain("suspend");
      expect(JSON.stringify(detailBody).toLowerCase()).not.toContain("sanción");

      const mineRes = await request(server())
        .get("/v1/orders/mine")
        .set("Cookie", infra.ownerCookie)
        .expect(200);
      const rawMineOrders = record(mineRes.body)["orders"];
      const mineOrders = Array.isArray(rawMineOrders)
        ? (rawMineOrders as Array<Record<string, unknown>>)
        : [];
      const mineOrder = mineOrders.find((o) => o["id"] === orderId);
      expect(mineOrder?.["status"]).toBe("CANCELLED_ADMIN");
      expect(mineOrder?.["cancelReasonCode"]).toBe("COURIER_UNAVAILABLE");
      expect(JSON.stringify(mineOrder).toLowerCase()).not.toContain("suspend");

      // 4. Seguimiento público: cancelReasonCode = COURIER_UNAVAILABLE, courierFirstName = null, cero PII/suspendido
      const trkRes = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
      const trkBody = record(trkRes.body);
      expect(trkBody["status"]).toBe("CANCELLED_ADMIN");
      expect(trkBody["cancelReasonCode"]).toBe("COURIER_UNAVAILABLE");
      expect(trkBody["courierFirstName"]).toBeNull();
      expect(trkBody["deliveryPin"]).toBeUndefined();
      expect(JSON.stringify(trkBody).toLowerCase()).not.toContain("carlos01");
      expect(JSON.stringify(trkBody).toLowerCase()).not.toContain("suspend");
      expect(JSON.stringify(trkBody).toLowerCase()).not.toContain("sanción");
    } finally {
      await pool.end();
    }
  });

  it("2A) carrera real (PIN de recogida gana vs suspensión): sin deadlock, pedido queda PICKED_UP y el domiciliario termina hasta DELIVERED", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const blocker = await pool.connect();
    try {
      const admin = await registerAdmin(pool, "ops-076-2a@example.invalid", "OPERATIONS");
      const infra = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "2a");

      const { orderId, trackingToken, pickupPin } = await createOrderAtPickup({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "076-race-2a",
      });

      // Barrera determinista: bloqueamos solo `orders` en una transacción auxiliar.
      // 1) `pickup-pin` adquiere `couriers FOR SHARE` y luego espera en `orders FOR UPDATE`.
      // 2) `suspend` intenta `couriers FOR UPDATE` y queda esperando detrás del `FOR SHARE` de `pickup-pin`.
      // 3) Al liberar la barrera, `pickup-pin` confirma PICKED_UP y luego `suspend` entra y respeta PICKED_UP.
      await blocker.query("BEGIN");
      await blocker.query(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);

      const pinPromise = request(server())
        .post(`/v1/orders/${orderId}/pickup-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: pickupPin })
        .then((res) => res);

      await waitForBlockedBackend(pool);

      const suspendPromise = request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Carrera PIN gana" })
        .then((res) => res);

      // Pequeña espera para que suspend entre a esperar en el cerrojo de couriers
      await new Promise((resolve) => setTimeout(resolve, 150));
      await blocker.query("COMMIT");

      const [pinRes, suspRes] = await Promise.all([pinPromise, suspendPromise]);
      expect(pinRes.status).toBe(201);
      expect(record(pinRes.body)["status"]).toBe("PICKED_UP");
      expect(suspRes.status).toBe(201);
      expect(record(suspRes.body)["status"]).toBe("SUSPENDED");

      // Invariante: pedido recogido NO se canceló y no se encoló ORDER_CANCELLED
      const orderRow = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(orderRow.rows[0]?.status).toBe("PICKED_UP");

      const outboxCount = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM notification_outbox WHERE template = 'ORDER_CANCELLED'`,
      );
      expect(Number(outboxCount.rows[0]?.count ?? "0")).toBe(0);

      // El domiciliario suspendido puede terminar el pedido ya recogido (AT_DROPOFF -> DELIVERED)
      await request(server())
        .post(`/v1/orders/${orderId}/at-dropoff`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(201);

      const trk = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
      const deliveryPin = String(record(trk.body)["deliveryPin"]);

      const delivered = await request(server())
        .post(`/v1/orders/${orderId}/delivery-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: deliveryPin })
        .expect(201);
      expect(record(delivered.body)["status"]).toBe("DELIVERED");
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await pool.end();
    }
  });

  it("2B) carrera real (suspensión gana vs PIN de recogida): sin deadlock, pedido queda CANCELLED_ADMIN con aviso y el PIN devuelve 409", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const blocker = await pool.connect();
    try {
      const admin = await registerAdmin(pool, "ops-076-2b@example.invalid", "OPERATIONS");
      const infra = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "2b");

      const { orderId, pickupPin } = await createOrderAtPickup({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "076-race-2b",
      });

      // Barrera determinista: bloqueamos `courier_availabilities` para que `suspend` tome `couriers FOR UPDATE`
      // y espere antes de cancelar; mientras tanto `pickup-pin` espera en `couriers FOR SHARE`.
      await blocker.query("BEGIN");
      await blocker.query(
        `SELECT "courierId" FROM courier_availabilities WHERE "courierId" = $1 FOR UPDATE`,
        [courier.courierId],
      );

      const suspendPromise = request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Carrera suspensión gana" })
        .then((res) => res);

      await waitForBlockedBackend(pool);

      const pinPromise = request(server())
        .post(`/v1/orders/${orderId}/pickup-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: pickupPin })
        .then((res) => res);

      await new Promise((resolve) => setTimeout(resolve, 150));
      await blocker.query("COMMIT");

      const [suspRes, pinRes] = await Promise.all([suspendPromise, pinPromise]);
      expect(suspRes.status).toBe(201);
      expect(pinRes.status).toBe(409);

      const orderRow = await pool.query<{ status: string; cancelReason: string | null }>(
        `SELECT status::text AS status, "cancelReason" FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(orderRow.rows[0]?.status).toBe("CANCELLED_ADMIN");
      expect(orderRow.rows[0]?.cancelReason).toBe("courier_suspended");

      const outbox = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM notification_outbox WHERE template = 'ORDER_CANCELLED'`,
      );
      expect(Number(outbox.rows[0]?.count ?? "0")).toBe(3);
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await pool.end();
    }
  });

  it("3) carrera real (suspensión vs aceptar oferta) en ambos sentidos: sin deadlock, nunca queda un pedido pre-recogida activo con domiciliario SUSPENDED", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const blocker = await pool.connect();
    try {
      const admin = await registerAdmin(pool, "ops-076-3@example.invalid", "OPERATIONS");
      const infra = await seedInfra(pool);

      // 3A: suspensión toma couriers FOR UPDATE primero, accept espera detrás -> accept recibe 409
      const courierA = await seedApprovedCourier(pool, "3a");
      const offerA = await createDirectOffer({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courierA.courierId,
      });

      await blocker.query("BEGIN");
      await blocker.query(
        `SELECT "courierId" FROM courier_availabilities WHERE "courierId" = $1 FOR UPDATE`,
        [courierA.courierId],
      );

      const suspendA = request(server())
        .post(`/v1/admin/couriers/${courierA.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Suspensión antes de aceptar" })
        .then((res) => res);
      await waitForBlockedBackend(pool);

      const acceptA = request(server())
        .post(`/v1/offers/${offerA.offerId}/accept`)
        .set("Authorization", `Bearer ${courierA.courierToken}`)
        .set("Idempotency-Key", "076-race-3a")
        .send({ ack: true })
        .then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await blocker.query("COMMIT");

      const [resSuspA, resAccA] = await Promise.all([suspendA, acceptA]);
      expect(resSuspA.status).toBe(201);
      expect(resAccA.status).toBe(409);

      const orderA = await pool.query<{ status: string; assignedCourierId: string | null }>(
        `SELECT status::text AS status, "assignedCourierId" FROM orders WHERE id = $1`,
        [offerA.orderId],
      );
      expect(orderA.rows[0]?.status).toBe("SEEKING_COURIER");
      expect(orderA.rows[0]?.assignedCourierId).toBeNull();

      // 3B: accept toma couriers FOR SHARE + avail FOR UPDATE primero y espera en orders FOR UPDATE;
      // suspend espera en couriers FOR UPDATE; al liberar orders, accept confirma ACCEPTED y
      // inmediatamente suspend entra y cancela ese pedido pre-recogida a CANCELLED_ADMIN + aviso.
      const courierB = await seedApprovedCourier(pool, "3b");
      const offerB = await createDirectOffer({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courierB.courierId,
      });

      await blocker.query("BEGIN");
      await blocker.query(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, [offerB.orderId]);

      const acceptB = request(server())
        .post(`/v1/offers/${offerB.offerId}/accept`)
        .set("Authorization", `Bearer ${courierB.courierToken}`)
        .set("Idempotency-Key", "076-race-3b")
        .send({ ack: true })
        .then((res) => res);
      await waitForBlockedBackend(pool);

      const suspendB = request(server())
        .post(`/v1/admin/couriers/${courierB.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Suspensión justo tras aceptar" })
        .then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await blocker.query("COMMIT");

      const [resAccB, resSuspB] = await Promise.all([acceptB, suspendB]);
      expect(resAccB.status).toBe(201);
      expect(resSuspB.status).toBe(201);

      const orderB = await pool.query<{ status: string; cancelReason: string | null }>(
        `SELECT status::text AS status, "cancelReason" FROM orders WHERE id = $1`,
        [offerB.orderId],
      );
      expect(orderB.rows[0]?.status).toBe("CANCELLED_ADMIN");
      expect(orderB.rows[0]?.cancelReason).toBe("courier_suspended");

      const pendingOffersB = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM dispatch_offers
         WHERE "courierId" = $1 AND status = 'PENDING'`,
        [courierB.courierId],
      );
      expect(Number(pendingOffersB.rows[0]?.count ?? "0")).toBe(0);
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await pool.end();
    }
  });

  it("4) carrera real (suspensión vs avance de oleadas): SKIP LOCKED evita deadlock y nunca crea oferta PENDING a un domiciliario suspendido", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const blocker = await pool.connect();
    try {
      const admin = await registerAdmin(pool, "ops-076-4@example.invalid", "OPERATIONS");
      const infra = await seedInfra(pool);
      // Domiciliario a ~5.8 km: fuera de oleada 1 (5 km), dentro de oleada 2 (6.5 km)
      const courier = await seedApprovedCourier(pool, "4w", {
        lon: BRANCH_LON,
        lat: COURIER_5800M_LAT,
      });

      // Publicar pedido OPEN sin candidatos en oleada 1 -> queda SEEKING_COURIER esperando oleada 2
      const draft = await request(server())
        .post("/v1/orders")
        .set("Cookie", infra.ownerCookie)
        .send({
          branchId: infra.branchId,
          foodAmountCop: 26000,
          deliveryFeeCop: 5500,
          paymentMethod: "CASH",
        })
        .expect(201);
      const orderId = String(record(draft.body)["id"]);

      const pub = await request(server())
        .post(`/v1/orders/${orderId}/publish`)
        .set("Cookie", infra.ownerCookie)
        .send({
          mode: "OPEN",
          customerName: "Cliente Oleada 076",
          customerPhone: "+573001110764",
          dropoffAddress: "Calle 8 # 4-76, Tocancipá",
          ...TEST_CONTACT_DECLARATION,
          longitude: -73.92,
          latitude: 4.97,
        })
        .expect(201);
      expect(record(pub.body)["status"]).toBe("SEEKING_COURIER");

      // Hacer que la oleada 2 ya sea elegible
      await pool.query(
        `UPDATE orders
         SET "nextWaveAt" = now() - interval '5 seconds',
             "seekingExpiresAt" = now() + interval '10 minutes'
         WHERE id = $1`,
        [orderId],
      );

      // Mantener `suspend` en vuelo con `couriers FOR UPDATE` retenido esperando `courier_availabilities`
      await blocker.query("BEGIN");
      await blocker.query(
        `SELECT "courierId" FROM courier_availabilities WHERE "courierId" = $1 FOR UPDATE`,
        [courier.courierId],
      );

      const suspendPromise = request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Carrera con avance de oleada" })
        .then((res) => res);
      await waitForBlockedBackend(pool);

      // Ejecutar advanceWaves mientras suspend retiene couriers FOR UPDATE:
      // SKIP LOCKED debe omitir al courier sin bloquear ni crear oferta.
      const expirationRepo = currentApp?.get(ExpirationRepository);
      if (expirationRepo === undefined) {
        throw new Error("No se resolvió ExpirationRepository");
      }
      const waveResult = await expirationRepo.advanceWaves(new Date());
      expect(waveResult.advancedOrders).toBe(1);
      expect(waveResult.createdOffers).toBe(0);

      await blocker.query("COMMIT");
      const suspRes = await suspendPromise;
      expect(suspRes.status).toBe(201);

      const offersAfter = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM dispatch_offers WHERE "courierId" = $1`,
        [courier.courierId],
      );
      expect(Number(offersAfter.rows[0]?.count ?? "0")).toBe(0);
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await pool.end();
    }
  });

  it("5) permisos sin cambio (REVIEWER/SECURITY/restaurante/domiciliario -> 403) y rehabilitar no reabre pedidos cancelados", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const ops = await registerAdmin(pool, "ops-076-5@example.invalid", "OPERATIONS");
      const reviewer = await registerAdmin(pool, "rev-076-5@example.invalid", "REVIEWER");
      const security = await registerAdmin(pool, "sec-076-5@example.invalid", "SECURITY");
      const infra = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "5p");

      const { orderId } = await createOrderAtPickup({
        ownerCookie: infra.ownerCookie,
        branchId: infra.branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "076-perm-5",
      });

      for (const forbiddenAuth of [
        { header: "Cookie", value: reviewer.cookie },
        { header: "Cookie", value: security.cookie },
        { header: "Cookie", value: infra.ownerCookie },
        { header: "Authorization", value: `Bearer ${courier.courierToken}` },
      ]) {
        await request(server())
          .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
          .set(forbiddenAuth.header, forbiddenAuth.value)
          .send({ reason: "Intento sin permiso" })
          .expect(403);
      }

      await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", ops.cookie)
        .send({ reason: "Suspensión válida" })
        .expect(201);

      await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/reinstate`)
        .set("Cookie", ops.cookie)
        .send({ reason: "Rehabilitado tras revisión" })
        .expect(201);

      // El pedido cancelado sigue CANCELLED_ADMIN tras rehabilitar
      const orderRow = await pool.query<{ status: string; cancelReason: string | null }>(
        `SELECT status::text AS status, "cancelReason" FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(orderRow.rows[0]?.status).toBe("CANCELLED_ADMIN");
      expect(orderRow.rows[0]?.cancelReason).toBe("courier_suspended");
    } finally {
      await pool.end();
    }
  });
});

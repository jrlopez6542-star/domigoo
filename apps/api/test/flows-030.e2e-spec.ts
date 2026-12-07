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
import { resetDatabase, TEST_CONTACT_DECLARATION } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-030";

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
    [reg.userId, `Admin ${role} 030`, role],
  );
  return { userId: reg.userId, cookie: reg.cookie ?? "" };
}

async function seedInfra(pool: Pool): Promise<{
  ownerCookie: string;
  restaurantId: string;
  branchId: string;
}> {
  await pool.query(`UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
  const tv = await pool.query<{ id: string }>(
    `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
     VALUES (gen_random_uuid(), 'Tarifa 030', 'PUBLISHED', now(), now())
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
       id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
       "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds", "publishedAt", "createdAt"
     ) VALUES (
       gen_random_uuid(), 'Politica 030', 'PUBLISHED', 3000, 120, 120, 600, 4, 120, now(), now()
     )`,
  );

  const owner = await registerUser("owner-030@example.invalid", "WEB");
  const ownerCookie = owner.cookie ?? "";
  const site = await request(server())
    .post("/v1/restaurants")
    .set("Cookie", ownerCookie)
    .send({
      legalName: "Restaurante 030 SAS",
      tradeName: "Comercio 030",
      nit: "9000300011",
      email: "local-030@example.invalid",
      phoneE164: "+573001110301",
      establishmentName: "Sede 030",
      branchName: "Principal",
      addressLine: "Calle 30 # 5-10, Tocancipá",
      longitude: -73.9132,
      latitude: 4.9655,
    })
    .expect(201);
  const restaurantId = String(record(site.body)["id"]);
  const branchId = String(record(site.body)["branchId"]);
  await activateRestaurantForTest(pool, restaurantId, branchId);

  const plan = await pool.query<{ id: string }>(
    `INSERT INTO subscription_plans (
       id, code, name, "priceCop", "periodDays", "trialDays", "maxBranches", "maxConcurrentOrders"
     ) VALUES (gen_random_uuid(), 'PLAN_030', 'Plan 030', 0, 30, 15, 2, 10)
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

  return { ownerCookie, restaurantId, branchId };
}

async function seedApprovedCourier(
  pool: Pool,
  suffix: string,
): Promise<{ courierId: string; userId: string; courierToken: string }> {
  const reg = await registerUser(`courier-${suffix}-030@example.invalid`, "MOBILE");
  const cRes = await pool.query<{ id: string }>(
    `INSERT INTO couriers (
       id, "userId", "documentType", "documentNumber", "firstName", "lastName",
       status, "registrationSource", "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, 'CC', $2, $3, 'Prueba', 'APPROVED', 'OPEN', now(), now()
     ) RETURNING id`,
    [reg.userId, `80030${suffix}`, `Domi${suffix}`],
  );
  const courierId = String(cRes.rows[0]?.id);
  await pool.query(
    `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', $2, CURRENT_DATE + 180, CURRENT_DATE + 180, 'ACTIVE', now(), now())`,
    [courierId, `D30${suffix}`],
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
      [courierId, docType, `d030/${courierId}/${docType}`],
    );
  }
  const geoDoc = await pool.query<{ id: string }>(
    `INSERT INTO legal_documents (id, kind, version, "contentHash", "publishedAt")
     VALUES (gen_random_uuid(), 'GEOLOCATION_CONSENT', $1, repeat('b', 64), now())
     RETURNING id`,
    [`030-geo-${suffix}`],
  );
  const consent = await pool.query<{ id: string }>(
    `INSERT INTO consent_records (id, "userId", "legalDocumentId", purpose, channel, "grantedAt")
     VALUES (gen_random_uuid(), $1, $2, 'GEOLOCATION', 'MOBILE', now())
     RETURNING id`,
    [reg.userId, geoDoc.rows[0]?.id],
  );
  await pool.query(
    `INSERT INTO courier_availabilities (
       "courierId", state, location, "recordedAt", "consentId", "updatedAt"
     ) VALUES (
       $1, 'AVAILABLE', ST_SetSRID(ST_MakePoint(-73.9135, 4.9658), 4326)::geography, now(), $2, now()
     )`,
    [courierId, consent.rows[0]?.id],
  );

  return { courierId, userId: reg.userId, courierToken: reg.token ?? "" };
}

async function createAcceptedOrder(input: {
  ownerCookie: string;
  branchId: string;
  courierId: string;
  courierToken: string;
  idemKey: string;
}): Promise<{ orderId: string; offerId: string; trackingToken: string; pickupPin: string }> {
  const draft = await request(server())
    .post("/v1/orders")
    .set("Cookie", input.ownerCookie)
    .send({
      branchId: input.branchId,
      foodAmountCop: 28000,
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
      customerName: "Cliente 030",
      customerPhone: "+573001110399",
      dropoffAddress: "Carrera 7 # 10-30, Tocancipá",
      ...TEST_CONTACT_DECLARATION,
      longitude: -73.92,
      latitude: 4.97,
    })
    .expect(201);
  const offerId = String(record(record(pub.body)["offer"])["id"]);

  await request(server())
    .post(`/v1/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${input.courierToken}`)
    .set("Idempotency-Key", input.idemKey)
    .send({ ack: true })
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

  return { orderId, offerId, trackingToken, pickupPin };
}

describe("ORDEN 030 — D01c: suspender courier cancela entregas no recogidas y deja terminar las recogidas (PostGIS)", () => {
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

  it("1) suspender con pedido ACCEPTED cancela a CANCELLED_ADMIN, cierra oferta, audita y se refleja en restaurante y seguimiento público", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerAdmin(pool, "ops-030-1@example.invalid", "OPERATIONS");
      const { ownerCookie, branchId } = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "01");

      const { orderId, offerId, trackingToken } = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "030-acc-1",
      });

      const susp = await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Incumplimiento operativo 030" })
        .expect(201);
      expect(record(susp.body)).toEqual({ id: courier.courierId, status: "SUSPENDED" });

      // Pedido cancelado con CANCELLED_ADMIN y motivo trazable courier_suspended
      const orderRow = await pool.query<{
        status: string;
        cancelReason: string | null;
        cancelledAt: Date | null;
      }>(`SELECT status::text AS status, "cancelReason", "cancelledAt" FROM orders WHERE id = $1`, [
        orderId,
      ]);
      expect(orderRow.rows[0]?.status).toBe("CANCELLED_ADMIN");
      expect(orderRow.rows[0]?.cancelReason).toBe("courier_suspended");
      expect(orderRow.rows[0]?.cancelledAt).not.toBeNull();

      // Oferta ACCEPTED cerrada coherentemente
      const offerRow = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM dispatch_offers WHERE id = $1`,
        [offerId],
      );
      expect(offerRow.rows[0]?.status).toBe("CANCELLED");

      // Historial order_events y audit_logs registrados
      const evRows = await pool.query<{
        fromStatus: string;
        toStatus: string;
        actorKind: string;
        actorId: string;
        reason: string | null;
      }>(
        `SELECT "fromStatus"::text AS "fromStatus", "toStatus"::text AS "toStatus",
                "actorKind"::text AS "actorKind", "actorId", reason
         FROM order_events
         WHERE "orderId" = $1 AND "toStatus" = 'CANCELLED_ADMIN'`,
        [orderId],
      );
      expect(evRows.rows).toEqual([
        {
          fromStatus: "ACCEPTED",
          toStatus: "CANCELLED_ADMIN",
          actorKind: "ADMIN",
          actorId: admin.userId,
          reason: "courier_suspended",
        },
      ]);

      const orderAudit = await pool.query<{
        action: string;
        reason: string;
        diff: Record<string, unknown>;
      }>(
        `SELECT action, reason, diff
         FROM audit_logs
         WHERE "entityType" = 'order' AND "entityId" = $1 AND action = 'order.cancelled'`,
        [orderId],
      );
      expect(orderAudit.rows).toHaveLength(1);
      expect(orderAudit.rows[0]?.reason).toBe("courier_suspended");
      expect(orderAudit.rows[0]?.diff).toEqual(
        expect.objectContaining({
          from: "ACCEPTED",
          to: "CANCELLED_ADMIN",
          reason: "courier_suspended",
          courierId: courier.courierId,
        }),
      );

      // Restaurante y cliente (tracking público) ven el pedido como CANCELLED_ADMIN
      const restOrder = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Cookie", ownerCookie)
        .expect(200);
      expect(record(restOrder.body)["status"]).toBe("CANCELLED_ADMIN");

      const restMine = await request(server())
        .get("/v1/orders/mine")
        .set("Cookie", ownerCookie)
        .expect(200);
      expect(record(restMine.body)["orders"]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: orderId, status: "CANCELLED_ADMIN" }),
        ]),
      );

      const publicTracking = await request(server())
        .get(`/v1/tracking/${trackingToken}`)
        .expect(200);
      expect(record(publicTracking.body)["status"]).toBe("CANCELLED_ADMIN");
    } finally {
      await pool.end();
    }
  });

  it("2) suspender con pedidos en ARRIVING_PICKUP y AT_PICKUP también los cancela a CANCELLED_ADMIN y cierra sus ofertas", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerAdmin(pool, "ops-030-2@example.invalid", "SUPERADMIN");
      const { ownerCookie, branchId } = await seedInfra(pool);

      // Caso A: ARRIVING_PICKUP
      const courierA = await seedApprovedCourier(pool, "02");
      const orderA = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courierA.courierId,
        courierToken: courierA.courierToken,
        idemKey: "030-arriving",
      });
      await request(server())
        .post(`/v1/orders/${orderA.orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${courierA.courierToken}`)
        .expect(201);

      await request(server())
        .post(`/v1/admin/couriers/${courierA.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Suspensión en ARRIVING_PICKUP" })
        .expect(201);

      // Caso B: AT_PICKUP
      const courierB = await seedApprovedCourier(pool, "03");
      const orderB = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courierB.courierId,
        courierToken: courierB.courierToken,
        idemKey: "030-at-pickup",
      });
      await request(server())
        .post(`/v1/orders/${orderB.orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${courierB.courierToken}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderB.orderId}/at-pickup`)
        .set("Authorization", `Bearer ${courierB.courierToken}`)
        .expect(201);

      await request(server())
        .post(`/v1/admin/couriers/${courierB.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Suspensión en AT_PICKUP" })
        .expect(201);

      const ordersCheck = await pool.query<{
        id: string;
        status: string;
        cancelReason: string | null;
      }>(
        `SELECT id, status::text AS status, "cancelReason"
         FROM orders
         WHERE id = ANY($1::uuid[])`,
        [[orderA.orderId, orderB.orderId]],
      );
      expect(ordersCheck.rows).toHaveLength(2);
      for (const row of ordersCheck.rows) {
        expect(row.status).toBe("CANCELLED_ADMIN");
        expect(row.cancelReason).toBe("courier_suspended");
      }

      const offersCheck = await pool.query<{ id: string; status: string }>(
        `SELECT id, status::text AS status FROM dispatch_offers WHERE id = ANY($1::uuid[])`,
        [[orderA.offerId, orderB.offerId]],
      );
      expect(offersCheck.rows.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);

      const eventsCheck = await pool.query<{ orderId: string; fromStatus: string }>(
        `SELECT "orderId", "fromStatus"::text AS "fromStatus"
         FROM order_events
         WHERE "orderId" = ANY($1::uuid[]) AND "toStatus" = 'CANCELLED_ADMIN' AND reason = 'courier_suspended'`,
        [[orderA.orderId, orderB.orderId]],
      );
      expect(eventsCheck.rows).toEqual(
        expect.arrayContaining([
          { orderId: orderA.orderId, fromStatus: "ARRIVING_PICKUP" },
          { orderId: orderB.orderId, fromStatus: "AT_PICKUP" },
        ]),
      );
    } finally {
      await pool.end();
    }
  });

  it("3) suspender con pedido ya PICKED_UP no lo toca y el courier suspendido puede completar at-dropoff + PIN hasta DELIVERED sin volver a AVAILABLE", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerAdmin(pool, "ops-030-3@example.invalid", "OPERATIONS");
      const { ownerCookie, branchId } = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "04");

      const { orderId, offerId, trackingToken, pickupPin } = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "030-picked",
      });

      await request(server())
        .post(`/v1/orders/${orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderId}/at-pickup`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderId}/pickup-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: pickupPin })
        .expect(201);

      // Suspender estando el pedido en PICKED_UP
      await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Suspensión tras recogida" })
        .expect(201);

      // Pedido sigue PICKED_UP y oferta sigue ACCEPTED
      const afterSuspOrder = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(afterSuspOrder.rows[0]?.status).toBe("PICKED_UP");

      const afterSuspOffer = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM dispatch_offers WHERE id = $1`,
        [offerId],
      );
      expect(afterSuspOffer.rows[0]?.status).toBe("ACCEPTED");

      // Obtener deliveryPin del seguimiento público
      const tracking = await request(server()).get(`/v1/tracking/${trackingToken}`).expect(200);
      const deliveryPin = String(record(tracking.body)["deliveryPin"]);
      expect(deliveryPin).toMatch(/^\d{6}$/);

      // El courier suspendido completa at-dropoff y delivery-pin hasta DELIVERED
      const dropoff = await request(server())
        .post(`/v1/orders/${orderId}/at-dropoff`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(201);
      expect(record(dropoff.body)["status"]).toBe("AT_DROPOFF");

      const delivered = await request(server())
        .post(`/v1/orders/${orderId}/delivery-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: deliveryPin })
        .expect(201);
      expect(record(delivered.body)["status"]).toBe("DELIVERED");

      // Al terminar, el courier sigue SUSPENDED y OFFLINE
      const courierState = await pool.query<{ status: string; avail: string }>(
        `SELECT c.status::text AS status, a.state::text AS avail
         FROM couriers c
         JOIN courier_availabilities a ON a."courierId" = c.id
         WHERE c.id = $1`,
        [courier.courierId],
      );
      expect(courierState.rows[0]).toEqual({ status: "SUSPENDED", avail: "OFFLINE" });
    } finally {
      await pool.end();
    }
  });

  it("4) courier SUSPENDED intentando arrive-pickup, at-pickup o pickup-pin responde 409 COURIER_SUSPENDED sin modificar el pedido", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const { ownerCookie, branchId } = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "05");

      const { orderId, pickupPin } = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "030-race",
      });

      // Simula condición de carrera: el courier queda SUSPENDED mientras el pedido sigue en pre-recogida
      await pool.query(`UPDATE couriers SET status = 'SUSPENDED' WHERE id = $1`, [
        courier.courierId,
      ]);

      // ACCEPTED -> arrive-pickup => 409
      const resArrive = await request(server())
        .post(`/v1/orders/${orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(409);
      expect(record(resArrive.body)["code"]).toBe("COURIER_SUSPENDED");

      // ARRIVING_PICKUP -> at-pickup => 409
      await pool.query(`UPDATE orders SET status = 'ARRIVING_PICKUP' WHERE id = $1`, [orderId]);
      const resAtPickup = await request(server())
        .post(`/v1/orders/${orderId}/at-pickup`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .expect(409);
      expect(record(resAtPickup.body)["code"]).toBe("COURIER_SUSPENDED");

      // AT_PICKUP -> pickup-pin => 409
      await pool.query(`UPDATE orders SET status = 'AT_PICKUP' WHERE id = $1`, [orderId]);
      const resPickupPin = await request(server())
        .post(`/v1/orders/${orderId}/pickup-pin`)
        .set("Authorization", `Bearer ${courier.courierToken}`)
        .send({ pin: pickupPin })
        .expect(409);
      expect(record(resPickupPin.body)["code"]).toBe("COURIER_SUSPENDED");

      // El estado del pedido no avanzó a PICKED_UP
      const stillAtPickup = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(stillAtPickup.rows[0]?.status).toBe("AT_PICKUP");
    } finally {
      await pool.end();
    }
  });

  it("5) doble suspensión es idempotente: no falla ni duplica cancelaciones, order_events ni audit_logs de pedido", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerAdmin(pool, "ops-030-5@example.invalid", "OPERATIONS");
      const { ownerCookie, branchId } = await seedInfra(pool);
      const courier = await seedApprovedCourier(pool, "06");

      const { orderId } = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courier.courierId,
        courierToken: courier.courierToken,
        idemKey: "030-idem",
      });

      await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Primera suspensión" })
        .expect(201);

      const second = await request(server())
        .post(`/v1/admin/couriers/${courier.courierId}/suspend`)
        .set("Cookie", admin.cookie)
        .send({ reason: "Segunda suspensión idempotente" })
        .expect(201);
      expect(record(second.body)).toEqual({ id: courier.courierId, status: "SUSPENDED" });

      const cancelEvents = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM order_events
         WHERE "orderId" = $1 AND "toStatus" = 'CANCELLED_ADMIN'`,
        [orderId],
      );
      expect(cancelEvents.rows[0]?.total).toBe(1);

      const orderAudits = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM audit_logs
         WHERE "entityType" = 'order' AND "entityId" = $1 AND action = 'order.cancelled'`,
        [orderId],
      );
      expect(orderAudits.rows[0]?.total).toBe(1);

      const courierAudits = await pool.query<{ diff: Record<string, unknown> }>(
        `SELECT diff
         FROM audit_logs
         WHERE "entityType" = 'courier' AND "entityId" = $1 AND action = 'courier.suspended'
         ORDER BY "createdAt" ASC`,
        [courier.courierId],
      );
      expect(courierAudits.rows).toHaveLength(2);
      expect(courierAudits.rows[0]?.diff["ordersCancelled"]).toBe(1);
      expect(courierAudits.rows[1]?.diff["ordersCancelled"]).toBe(0);
      expect(courierAudits.rows[1]?.diff["offersCancelled"]).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it("6) permisos sin cambios: solo SUPERADMIN y OPERATIONS pueden suspender; REVIEWER, SECURITY, restaurante y domiciliario reciben 403", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const superadmin = await registerAdmin(pool, "super-030-6@example.invalid", "SUPERADMIN");
      const ops = await registerAdmin(pool, "ops-030-6@example.invalid", "OPERATIONS");
      const reviewer = await registerAdmin(pool, "rev-030-6@example.invalid", "REVIEWER");
      const security = await registerAdmin(pool, "sec-030-6@example.invalid", "SECURITY");
      const { ownerCookie, branchId } = await seedInfra(pool);
      const courier1 = await seedApprovedCourier(pool, "07");
      const courier2 = await seedApprovedCourier(pool, "08");

      const { orderId } = await createAcceptedOrder({
        ownerCookie,
        branchId,
        courierId: courier1.courierId,
        courierToken: courier1.courierToken,
        idemKey: "030-perms-1",
      });

      // Roles no autorizados -> 403
      for (const cookie of [reviewer.cookie, security.cookie, ownerCookie]) {
        await request(server())
          .post(`/v1/admin/couriers/${courier1.courierId}/suspend`)
          .set("Cookie", cookie)
          .send({ reason: "Intento no autorizado" })
          .expect(403);
      }
      await request(server())
        .post(`/v1/admin/couriers/${courier1.courierId}/suspend`)
        .set("Authorization", `Bearer ${courier1.courierToken}`)
        .send({ reason: "Intento propio courier" })
        .expect(403);

      // Ni el courier ni su pedido fueron alterados
      const unchanged = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(unchanged.rows[0]?.status).toBe("ACCEPTED");

      // OPERATIONS puede suspender
      await request(server())
        .post(`/v1/admin/couriers/${courier1.courierId}/suspend`)
        .set("Cookie", ops.cookie)
        .send({ reason: "Autorizado OPERATIONS" })
        .expect(201);

      // SUPERADMIN puede suspender
      await request(server())
        .post(`/v1/admin/couriers/${courier2.courierId}/suspend`)
        .set("Cookie", superadmin.cookie)
        .send({ reason: "Autorizado SUPERADMIN" })
        .expect(201);
    } finally {
      await pool.end();
    }
  });
});

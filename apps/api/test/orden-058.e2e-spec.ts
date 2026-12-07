import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { ExpirationRepository } from "../src/orders/expiration.repository.js";
import { activateRestaurantForTest } from "./activate-restaurant.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase, TEST_CONTACT_DECLARATION } from "./reset-db.js";
import { registerSetupSuperadmin } from "./setup-superadmin.js";
import { testEnv } from "./test-env.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";
const pdf = Buffer.from("%PDF-1.4\n% archivo sintetico de prueba\n%%EOF\n");
const documentTypes = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
];

// Sede en Tocancipá y posiciones calibradas en metros hacia el norte (1° lat ≈ 111.3 km):
const BRANCH_LON = -73.9132;
const BRANCH_LAT = 4.9655;
const DROPOFF_LON = -73.912;
const DROPOFF_LAT = 4.9665;
const COURIER_5800M_LAT = 5.0176; // ~5.8 km: fuera de 5000 m (oleada 1), dentro de 6500 m (oleada 2)
const COURIER_7200M_LAT = 5.0302; // ~7.2 km: fuera de 6500 m (oleada 2), dentro de 8000 m (oleada 3)
const COURIER_9200M_LAT = 5.0481; // ~9.2 km: fuera del tope 8000 m (nunca recibe oferta)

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

async function register(email: string): Promise<string> {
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
  return String(record(created.body)["token"]);
}

async function approveCourier(
  token: string,
  reviewer: string,
  legalDocumentId: string,
  documentNumber: string,
  plate: string,
): Promise<string> {
  await request(server())
    .post("/v1/consents")
    .set("Authorization", `Bearer ${token}`)
    .send({ legalDocumentId, purpose: "DOCUMENT_STORAGE", channel: "MOBILE" })
    .expect(201);
  const created = await request(server())
    .post("/v1/couriers")
    .set("Authorization", `Bearer ${token}`)
    .send({ documentType: "CC", documentNumber, firstName: "Persona", lastName: "Oleada" })
    .expect(201);
  for (const type of documentTypes) {
    await request(server())
      .post("/v1/couriers/me/documents")
      .set("Authorization", `Bearer ${token}`)
      .field("type", type)
      .attach("file", pdf, { filename: "sintetico.pdf", contentType: "application/pdf" })
      .expect(201);
  }
  await request(server())
    .post("/v1/couriers/me/vehicle")
    .set("Authorization", `Bearer ${token}`)
    .send({ plate, soatExpiresOn: "2027-04-01", techExpiresOn: "2027-08-01" })
    .expect(201);
  const opened = await request(server())
    .post("/v1/couriers/me/verification-cases")
    .set("Authorization", `Bearer ${token}`)
    .expect(201);
  await request(server())
    .post(`/v1/admin/verification-cases/${String(record(opened.body)["id"])}/decision`)
    .set("Authorization", `Bearer ${reviewer}`)
    .send({
      outcome: "APPROVED",
      reasonCode: "EXPEDIENTE_OK",
      comment: "Revision humana sintetica ORDEN 058",
    })
    .expect(201);
  return String(record(created.body)["id"]);
}

async function setCourierAvailableAt(
  token: string,
  gpsDocId: string,
  longitude: number,
  latitude: number,
): Promise<void> {
  await request(server())
    .post("/v1/consents")
    .set("Authorization", `Bearer ${token}`)
    .send({ legalDocumentId: gpsDocId, purpose: "GEOLOCATION", channel: "MOBILE" })
    .expect(201);
  await request(server())
    .post("/v1/couriers/me/availability")
    .set("Authorization", `Bearer ${token}`)
    .send({ state: "AVAILABLE" })
    .expect(201);
  await request(server())
    .post("/v1/couriers/me/location")
    .set("Authorization", `Bearer ${token}`)
    .send({ longitude, latitude, accuracyM: 12 })
    .expect(201);
}

describe("ORDEN 058 — búsqueda abierta por oleadas + oferta de 3 minutos", () => {
  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl, { seedContactNotice: true });
    currentApp = await createApp(testEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" }));
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  async function seedBaseScenario() {
    const owner = await register("dueno-058@example.invalid");
    const reviewer = await register("revisor-058@example.invalid");
    const courierA = await register("courier-a-058@example.invalid");
    const courierB = await register("courier-b-058@example.invalid");
    const courierC = await register("courier-c-058@example.invalid");

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const reviewerUser = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE email = 'revisor-058@example.invalid'`,
      );
      await pool.query(
        `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
         VALUES ($1, 'Revisor 058', 'REVIEWER', now(), now())`,
        [reviewerUser.rows[0]?.id],
      );

      // Tarifa publicada
      await pool.query(`UPDATE tariff_versions SET status = 'RETIRED' WHERE status = 'PUBLISHED'`);
      const version = await pool.query<{ id: string }>(
        `INSERT INTO tariff_versions (id, name, status, "publishedAt", "createdAt")
         VALUES (gen_random_uuid(), 'Tarifa 058', 'PUBLISHED', now(), now())
         RETURNING id`,
      );
      await pool.query(
        `INSERT INTO tariff_rules (
           id, "versionId", "zoneId", "baseFeeCop", "perKmCop", "minimumFeeCop",
           "nightMultiplierBps", "nightStartsMinute", "nightEndsMinute"
         ) VALUES (gen_random_uuid(), $1, NULL, 5500, 1000, 5500, 10000, 0, 0)`,
        [version.rows[0]?.id],
      );

      // Política de fábrica ORDEN 058: radio 5000, TTL 180/180, búsqueda 900, oleada cada 180, +1500 hasta 8000
      await pool.query(
        `UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`,
      );
      await pool.query(
        `INSERT INTO operations_policies (
           id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
           "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds",
           "waveIntervalSeconds", "radiusGrowthMeters", "maxRadiusMeters", "publishedAt", "createdAt"
         ) VALUES (
           gen_random_uuid(), 'Politica Oleadas 058', 'PUBLISHED',
           5000, 180, 180, 900, 5, 120, 180, 1500, 8000, now(), now()
         )`,
      );

      const superadmin = await registerSetupSuperadmin(
        server(),
        databaseUrl,
        "superadmin-058@example.invalid",
      );

      const docLegalRes = await request(server())
        .post("/v1/legal-documents")
        .set("Authorization", `Bearer ${superadmin}`)
        .send({
          kind: "DOCUMENT_PROCESSING",
          version: "2026-058-doc",
          content: "Texto sintetico de tratamiento de documentos ORDEN 058",
          status: "PUBLISHED",
        })
        .expect(201);
      const gpsLegalRes = await request(server())
        .post("/v1/legal-documents")
        .set("Authorization", `Bearer ${superadmin}`)
        .send({
          kind: "GEOLOCATION_CONSENT",
          version: "2026-058-gps",
          content: "Texto sintetico de geolocalizacion ORDEN 058",
          status: "PUBLISHED",
        })
        .expect(201);
      const docLegalId = String(record(docLegalRes.body)["id"]);
      const gpsLegalId = String(record(gpsLegalRes.body)["id"]);

      const restaurantRes = await request(server())
        .post("/v1/restaurants")
        .set("Authorization", `Bearer ${owner}`)
        .send({
          legalName: "Restaurante Oleadas S.A.S.",
          tradeName: "Comidas Oleadas",
          nit: "900580001",
          email: "rest-058@example.invalid",
          phoneE164: "+573005800001",
          establishmentName: "Establecimiento 058",
          branchName: "Sede Tocancipá 058",
          addressLine: "Carrera 6 # 10-20, Tocancipá",
          longitude: BRANCH_LON,
          latitude: BRANCH_LAT,
        })
        .expect(201);
      const restaurantId = String(record(restaurantRes.body)["id"]);
      const branchId = String(record(restaurantRes.body)["branchId"]);

      const plan = await pool.query<{ id: string }>(
        `INSERT INTO subscription_plans (
           id, code, name, "priceCop", "periodDays", "trialDays", "maxBranches", "maxConcurrentOrders", "createdAt"
         ) VALUES (gen_random_uuid(), 'oleadas-058', 'Mensual 058', 45000, 30, 0, 2, 10, now())
         RETURNING id`,
      );
      await pool.query(
        `INSERT INTO restaurant_subscriptions (
           id, "restaurantId", "planId", "priceCop", status, "isCurrent",
           "periodStartsAt", "periodEndsAt", "createdAt", "updatedAt"
         ) VALUES (
           gen_random_uuid(), $1, $2, 45000, 'ACTIVE', true, now(), now() + interval '30 days', now(), now()
         )`,
        [restaurantId, plan.rows[0]?.id],
      );
      await activateRestaurantForTest(pool, restaurantId, branchId);

      const courierAId = await approveCourier(
        courierA,
        reviewer,
        docLegalId,
        "1058000001",
        "OL58A1",
      );
      const courierBId = await approveCourier(
        courierB,
        reviewer,
        docLegalId,
        "1058000002",
        "OL58B1",
      );
      const courierCId = await approveCourier(
        courierC,
        reviewer,
        docLegalId,
        "1058000003",
        "OL58C1",
      );

      return {
        owner,
        courierA,
        courierB,
        courierC,
        courierAId,
        courierBId,
        courierCId,
        branchId,
        gpsLegalId,
      };
    } finally {
      await pool.end();
    }
  }

  it("publica OPEN sin candidatos en SEEKING_COURIER, expande oleadas sin duplicados concurrentes, excluye DECLINED y vence a los 900s", async () => {
    const s = await seedBaseScenario();
    if (currentApp === undefined) {
      throw new Error("La aplicación no arrancó");
    }
    const expiration = currentApp.get(ExpirationRepository);

    // Ubicar couriers fuera del radio inicial de 5000 m: A a 5.8 km, B a 7.2 km, C a 9.2 km.
    await setCourierAvailableAt(s.courierA, s.gpsLegalId, BRANCH_LON, COURIER_5800M_LAT);
    await setCourierAvailableAt(s.courierB, s.gpsLegalId, BRANCH_LON, COURIER_7200M_LAT);
    await setCourierAvailableAt(s.courierC, s.gpsLegalId, BRANCH_LON, COURIER_9200M_LAT);

    const draftRes = await request(server())
      .post("/v1/orders")
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        branchId: s.branchId,
        foodAmountCop: 28000,
        deliveryFeeCop: 7000,
        paymentMethod: "CASH",
      })
      .expect(201);
    const orderId = String(record(draftRes.body)["id"]);

    // 1. Publicar OPEN sin ningún candidato en 5000 m -> 201 SEEKING_COURIER con offers: [] y search
    const published = await request(server())
      .post(`/v1/orders/${orderId}/publish`)
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        mode: "OPEN",
        customerName: "Cliente Oleada",
        customerPhone: "+573005800099",
        dropoffAddress: "Calle 8 # 4-15, Tocancipá",
        longitude: DROPOFF_LON,
        latitude: DROPOFF_LAT,
        ...TEST_CONTACT_DECLARATION,
      })
      .expect(201);

    const pubBody = record(published.body);
    expect(pubBody["status"]).toBe("SEEKING_COURIER");
    expect(pubBody["offers"]).toEqual([]);
    const pubSearch = record(pubBody["search"]);
    expect(pubSearch["wave"]).toBe(1);
    expect(pubSearch["maxWaves"]).toBe(5);
    expect(pubSearch["currentRadiusMeters"]).toBe(5000);
    expect(pubSearch["offersPending"]).toBe(0);
    expect(typeof pubSearch["nextWaveAt"]).toBe("string");
    expect(typeof pubSearch["expiresAt"]).toBe("string");

    // 2. Verificar GET /v1/orders/mine y GET /v1/orders/:id para restaurante
    const mine1 = await request(server())
      .get("/v1/orders/mine")
      .set("Authorization", `Bearer ${s.owner}`)
      .expect(200);
    const mineOrders = record(mine1.body)["orders"] as Record<string, unknown>[];
    expect(mineOrders[0]?.["search"]).toEqual(pubSearch);

    const detail1 = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${s.owner}`)
      .expect(200);
    expect(record(detail1.body)["search"]).toEqual(pubSearch);
    // Cero identidades de domiciliarios en search
    expect(Object.keys(record(record(detail1.body)["search"])).sort()).toEqual([
      "currentRadiusMeters",
      "expiresAt",
      "maxWaves",
      "nextWaveAt",
      "offersPending",
      "wave",
    ]);

    // 3. Oleada 2 (t + 185 s, radio 6500 m): correr advanceWaves dos veces en paralelo -> 1 oferta (Courier A), cero duplicados
    const tWave2 = new Date(Date.now() + 185_000);
    const [r1, r2] = await Promise.all([
      expiration.advanceWaves(tWave2),
      expiration.advanceWaves(tWave2),
    ]);
    expect(r1.advancedOrders + r2.advancedOrders).toBe(1);
    expect(r1.createdOffers + r2.createdOffers).toBe(1);

    const availA = await request(server())
      .get("/v1/offers/available")
      .set("Authorization", `Bearer ${s.courierA}`)
      .expect(200);
    const offersA = record(availA.body)["offers"] as Record<string, unknown>[];
    expect(offersA).toHaveLength(1);
    const offerAId = String(offersA[0]?.["offerId"]);

    const availBWave2 = await request(server())
      .get("/v1/offers/available")
      .set("Authorization", `Bearer ${s.courierB}`)
      .expect(200);
    expect(record(availBWave2.body)["offers"]).toEqual([]);

    const detail2 = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${s.owner}`)
      .expect(200);
    expect(record(record(detail2.body)["search"])["wave"]).toBe(2);
    expect(record(record(detail2.body)["search"])["currentRadiusMeters"]).toBe(6500);
    expect(record(record(detail2.body)["search"])["offersPending"]).toBe(1);

    // 4. Courier A rechaza su oferta -> debe quedar EXCLUIDO de las oleadas siguientes
    await request(server())
      .post(`/v1/offers/${offerAId}/decline`)
      .set("Authorization", `Bearer ${s.courierA}`)
      .expect(201);

    // 5. Oleada 3 (t + 370 s, radio 8000 m = tope): Courier B recibe oferta, Courier A NO (DECLINED), Courier C NO (>8000 m)
    const tWave3 = new Date(Date.now() + 370_000);
    const wave3 = await expiration.advanceWaves(tWave3);
    expect(wave3).toEqual({ advancedOrders: 1, createdOffers: 1 });

    const availBWave3 = await request(server())
      .get("/v1/offers/available")
      .set("Authorization", `Bearer ${s.courierB}`)
      .expect(200);
    const offersB = record(availBWave3.body)["offers"] as Record<string, unknown>[];
    expect(offersB).toHaveLength(1);

    const availCWave3 = await request(server())
      .get("/v1/offers/available")
      .set("Authorization", `Bearer ${s.courierC}`)
      .expect(200);
    expect(record(availCWave3.body)["offers"]).toEqual([]);

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const offersForA = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM dispatch_offers WHERE "orderId" = $1 AND "courierId" = $2`,
        [orderId, s.courierAId],
      );
      expect(offersForA.rows[0]?.count).toBe("1");

      // 6. Probar exclusión de oferta PENDING vigente: si adelantamos nextWaveAt mientras la oferta de B sigue PENDING, B no recibe duplicado
      await pool.query(
        `UPDATE orders SET "nextWaveAt" = now() - interval '1 second' WHERE id = $1`,
        [orderId],
      );
      const wave4WhilePending = await expiration.advanceWaves(new Date(Date.now() + 380_000));
      expect(wave4WhilePending).toEqual({ advancedOrders: 1, createdOffers: 0 });
      const offersForB = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM dispatch_offers WHERE "orderId" = $1 AND "courierId" = $2`,
        [orderId, s.courierBId],
      );
      expect(offersForB.rows[0]?.count).toBe("1");
    } finally {
      await pool.end();
    }

    // 7. A los 910 s expireStale vence el pedido a EXPIRED y quita search de la vista de restaurante
    const expired = await expiration.expireStale(new Date(Date.now() + 910_000));
    expect(expired.expiredOrders).toBe(1);

    const detailExpired = await request(server())
      .get(`/v1/orders/${orderId}`)
      .set("Authorization", `Bearer ${s.owner}`)
      .expect(200);
    expect(record(detailExpired.body)["status"]).toBe("EXPIRED");
    expect("search" in record(detailExpired.body)).toBe(false);
  }, 120_000);

  it("cancelar en SEEKING_COURIER encola OFFER_WITHDRAWN, DIRECT mantiene 422 y ni domiciliario ni tracking exponen search", async () => {
    const s = await seedBaseScenario();

    // Courier A dentro del radio inicial (500 m)
    await setCourierAvailableAt(s.courierA, s.gpsLegalId, BRANCH_LON, BRANCH_LAT + 0.004);
    // Courier B fuera del radio (7.2 km) para probar DIRECT 422
    await setCourierAvailableAt(s.courierB, s.gpsLegalId, BRANCH_LON, COURIER_7200M_LAT);

    // 1. DIRECT con domiciliario fuera de radio -> 422 con el mensaje exacto
    const directDraft = await request(server())
      .post("/v1/orders")
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        branchId: s.branchId,
        foodAmountCop: 20000,
        deliveryFeeCop: 6500,
        paymentMethod: "CASH",
      })
      .expect(201);
    const directOrderId = String(record(directDraft.body)["id"]);

    const directFailed = await request(server())
      .post(`/v1/orders/${directOrderId}/publish`)
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        mode: "DIRECT",
        courierId: s.courierBId,
        customerName: "Cliente Directo",
        customerPhone: "+573005800088",
        dropoffAddress: "Calle 5 # 2-10, Tocancipá",
        longitude: DROPOFF_LON,
        latitude: DROPOFF_LAT,
        ...TEST_CONTACT_DECLARATION,
      })
      .expect(422);
    expect(record(directFailed.body)["message"]).toBe(
      "El domiciliario elegido no está disponible ahora",
    );

    // 2. Publicar OPEN con Courier A disponible -> cancelar como restaurante -> OFFER_WITHDRAWN en outbox
    const cancelDraft = await request(server())
      .post("/v1/orders")
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        branchId: s.branchId,
        foodAmountCop: 22000,
        deliveryFeeCop: 6500,
        paymentMethod: "NEQUI",
      })
      .expect(201);
    const cancelOrderId = String(record(cancelDraft.body)["id"]);

    const pubCancel = await request(server())
      .post(`/v1/orders/${cancelOrderId}/publish`)
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        mode: "OPEN",
        customerName: "Cliente Cancela",
        customerPhone: "+573005800077",
        dropoffAddress: "Calle 6 # 3-11, Tocancipá",
        longitude: DROPOFF_LON,
        latitude: DROPOFF_LAT,
        ...TEST_CONTACT_DECLARATION,
      })
      .expect(201);
    const createdOffers = record(pubCancel.body)["offers"] as Record<string, unknown>[];
    expect(createdOffers).toHaveLength(1);
    const pendingOfferId = String(createdOffers[0]?.["id"]);

    await request(server())
      .post(`/v1/orders/${cancelOrderId}/cancel`)
      .set("Authorization", `Bearer ${s.owner}`)
      .send({ reason: "Cliente canceló por WhatsApp" })
      .expect(201);

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const offerRow = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM dispatch_offers WHERE id = $1`,
        [pendingOfferId],
      );
      expect(offerRow.rows[0]?.status).toBe("CANCELLED");

      const outbox = await pool.query<{ template: string; payload: Record<string, unknown> }>(
        `SELECT template, payload FROM notification_outbox
         WHERE template = 'OFFER_WITHDRAWN' AND payload->>'orderId' = $1`,
        [cancelOrderId],
      );
      expect(outbox.rows).toHaveLength(1);
      expect(outbox.rows[0]?.payload).toEqual({
        offerId: pendingOfferId,
        orderId: cancelOrderId,
        reason: "Cliente canceló por WhatsApp",
      });
    } finally {
      await pool.end();
    }

    // 3. Regresión: ni la vista del domiciliario ni GET /v1/tracking/:token incluyen `search`
    const acceptDraft = await request(server())
      .post("/v1/orders")
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        branchId: s.branchId,
        foodAmountCop: 24000,
        deliveryFeeCop: 6500,
        paymentMethod: "CASH",
      })
      .expect(201);
    const acceptOrderId = String(record(acceptDraft.body)["id"]);

    const pubAccept = await request(server())
      .post(`/v1/orders/${acceptOrderId}/publish`)
      .set("Authorization", `Bearer ${s.owner}`)
      .send({
        mode: "OPEN",
        customerName: "Cliente Acepta",
        customerPhone: "+573005800066",
        dropoffAddress: "Calle 7 # 4-12, Tocancipá",
        longitude: DROPOFF_LON,
        latitude: DROPOFF_LAT,
        ...TEST_CONTACT_DECLARATION,
      })
      .expect(201);
    const acceptOfferId = String(
      (record(pubAccept.body)["offers"] as Record<string, unknown>[])[0]?.["id"],
    );

    // Crear enlace de tracking mientras aún está en SEEKING_COURIER para probar tracking en SEEKING_COURIER
    const trackingLinkRes = await request(server())
      .post(`/v1/orders/${acceptOrderId}/tracking-link`)
      .set("Authorization", `Bearer ${s.owner}`)
      .expect(201);
    const trackingToken = String(record(trackingLinkRes.body)["token"]);

    const publicTrackingSeeking = await request(server())
      .get(`/v1/tracking/${trackingToken}`)
      .expect(200);
    expect("search" in record(publicTrackingSeeking.body)).toBe(false);

    // Domiciliario A acepta
    await request(server())
      .post(`/v1/offers/${acceptOfferId}/accept`)
      .set("Authorization", `Bearer ${s.courierA}`)
      .set("Idempotency-Key", "orden-058-accept-1")
      .send({})
      .expect(201);

    const courierDetail = await request(server())
      .get(`/v1/orders/${acceptOrderId}`)
      .set("Authorization", `Bearer ${s.courierA}`)
      .expect(200);
    expect("search" in record(courierDetail.body)).toBe(false);

    const courierMine = await request(server())
      .get("/v1/orders/mine")
      .set("Authorization", `Bearer ${s.courierA}`)
      .expect(200);
    const courierOrders = record(courierMine.body)["orders"] as Record<string, unknown>[];
    expect(courierOrders).toHaveLength(1);
    expect("search" in (courierOrders[0] ?? {})).toBe(false);
  }, 120_000);
});

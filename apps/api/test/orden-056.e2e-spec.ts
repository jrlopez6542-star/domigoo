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
const password = "clave-de-prueba-056";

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

async function registerUser(email: string): Promise<{ id: string; token: string }> {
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
  return {
    id: String(body["id"]),
    token: String(body["token"]),
  };
}

describe("ORDEN 056 — Vista ampliada del domiciliario asignado, ofertas sin teléfonos y cancelación previa a recogida", () => {
  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    currentApp = await createApp(readEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" }));
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("expone recogida, teléfonos y coordenadas solo al asignado según el estado; oculta en terminal; offers/available y vista de restaurante intactos", async () => {
    const owner = await registerUser("owner-056@example.invalid");
    const assigned = await registerUser("courier1-056@example.invalid");
    const other = await registerUser("courier2-056@example.invalid");

    const siteRes = await request(server())
      .post("/v1/restaurants")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        legalName: "Razon Social 056",
        tradeName: "Asadero Tocancipá 056",
        nit: "900000561",
        email: "local-056@example.invalid",
        phoneE164: "+573009990056",
        establishmentName: "Sede Tocancipá",
        branchName: "Sucursal Centro",
        addressLine: "Cra 4 # 10-20, Tocancipá",
        longitude: -73.9132,
        latitude: 4.9655,
      })
      .expect(201);
    const restaurantId = String(record(siteRes.body)["id"]);
    const branchId = String(record(siteRes.body)["branchId"]);

    const db = new Pool({ connectionString: databaseUrl });
    try {
      await activateRestaurantForTest(db, restaurantId, branchId);

      // Crear los dos domiciliarios aprobados con ubicación vigente
      const c1Res = await db.query<{ id: string }>(
        `INSERT INTO couriers (
           id, "userId", "documentType", "documentNumber", "firstName", "lastName",
           status, "registrationSource", "createdAt", "updatedAt"
         ) VALUES (gen_random_uuid(), $1, 'CC', '80056001', 'Carlos', 'Asignado', 'APPROVED', 'OPEN', now(), now())
         RETURNING id`,
        [assigned.id],
      );
      const courier1Id = c1Res.rows[0]?.id;
      if (!courier1Id) throw new Error("No se creó courier 1");

      const c2Res = await db.query<{ id: string }>(
        `INSERT INTO couriers (
           id, "userId", "documentType", "documentNumber", "firstName", "lastName",
           status, "registrationSource", "createdAt", "updatedAt"
         ) VALUES (gen_random_uuid(), $1, 'CC', '80056002', 'Laura', 'Ajena', 'APPROVED', 'OPEN', now(), now())
         RETURNING id`,
        [other.id],
      );
      const courier2Id = c2Res.rows[0]?.id;
      if (!courier2Id) throw new Error("No se creó courier 2");

      for (const cid of [courier1Id, courier2Id]) {
        await db.query(
          `INSERT INTO courier_availabilities ("courierId", state, "updatedAt")
           VALUES ($1, 'AVAILABLE', now())`,
          [cid],
        );
      }

      // Crear borrador y simular estado SEEKING_COURIER con oferta pendiente para verificar offers/available
      const draft1 = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          branchId,
          foodAmountCop: 38000,
          deliveryFeeCop: 6500,
          paymentMethod: "CASH",
        })
        .expect(201);
      const orderId = String(record(draft1.body)["id"]);

      await db.query(
        `UPDATE orders
         SET status = 'SEEKING_COURIER',
             "customerName" = 'Camila Ficticia',
             "customerPhoneE164" = '+573105550056',
             "dropoffAddress" = 'Vereda Canavita Km 2',
             "pickupLocation" = (SELECT location FROM branches WHERE id = $2),
             "dropoffLocation" = ST_SetSRID(ST_MakePoint(-73.9185, 4.9712), 4326)::geography,
             "updatedAt" = now()
         WHERE id = $1`,
        [orderId, branchId],
      );
      await db.query(
        `INSERT INTO dispatch_offers (
           id, "orderId", "courierId", wave, status, "expiresAt", "createdAt"
         ) VALUES (gen_random_uuid(), $1, $2, 1, 'PENDING', now() + interval '5 minutes', now())`,
        [orderId, courier1Id],
      );

      // 1. GET /v1/offers/available sigue SIN teléfonos ni coordenadas antes de aceptar
      const offersRes = await request(server())
        .get("/v1/offers/available")
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      const rawOffers = record(offersRes.body)["offers"];
      const offersList = Array.isArray(rawOffers)
        ? (rawOffers as Array<Record<string, unknown>>)
        : [];
      expect(offersList).toHaveLength(1);
      const offer = offersList[0] ?? {};
      expect(offer["restaurantName"]).toBe("Asadero Tocancipá 056");
      for (const secretKey of [
        "restaurantPhone",
        "customerPhone",
        "pickupLongitude",
        "pickupLatitude",
        "dropoffLongitude",
        "dropoffLatitude",
      ]) {
        expect(secretKey in offer).toBe(false);
      }

      // 2. Asignar en ACCEPTED al courier 1
      await db.query(
        `UPDATE orders
         SET status = 'ACCEPTED', "assignedCourierId" = $2, "acceptedAt" = now(), "updatedAt" = now()
         WHERE id = $1`,
        [orderId, courier1Id],
      );

      // Otro domiciliario recibe 404
      await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${other.token}`)
        .expect(404);

      // Domiciliario asignado en ACCEPTED ve todos los datos de recogida + teléfonos + coordenadas
      const acceptedDetail = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      const acceptedBody = record(acceptedDetail.body);
      expect(acceptedBody).toMatchObject({
        status: "ACCEPTED",
        restaurantName: "Asadero Tocancipá 056",
        branchName: "Sucursal Centro",
        pickupAddress: "Cra 4 # 10-20, Tocancipá",
        restaurantPhone: "+573009990056",
        customerPhone: "+573105550056",
        dropoffAddress: "Vereda Canavita Km 2",
      });
      expect(Number(acceptedBody["pickupLongitude"])).toBeCloseTo(-73.9132, 4);
      expect(Number(acceptedBody["pickupLatitude"])).toBeCloseTo(4.9655, 4);
      expect(Number(acceptedBody["dropoffLongitude"])).toBeCloseTo(-73.9185, 4);
      expect(Number(acceptedBody["dropoffLatitude"])).toBeCloseTo(4.9712, 4);
      expect("foodAmountCop" in acceptedBody).toBe(false);

      // GET /v1/orders/mine también entrega los mismos campos al domiciliario asignado
      const mineAccepted = await request(server())
        .get("/v1/orders/mine")
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      const rawMineOrders = record(mineAccepted.body)["orders"];
      const mineAcceptedOrders = Array.isArray(rawMineOrders)
        ? (rawMineOrders as Array<Record<string, unknown>>)
        : [];
      expect(mineAcceptedOrders[0]).toMatchObject({
        id: orderId,
        restaurantName: "Asadero Tocancipá 056",
        branchName: "Sucursal Centro",
        pickupAddress: "Cra 4 # 10-20, Tocancipá",
        restaurantPhone: "+573009990056",
        customerPhone: "+573105550056",
      });
      expect(Number(mineAcceptedOrders[0]?.["pickupLongitude"])).toBeCloseTo(-73.9132, 4);
      expect(Number(mineAcceptedOrders[0]?.["dropoffLatitude"])).toBeCloseTo(4.9712, 4);

      // Regresión: vista del restaurante en GET orders/:id y orders/mine NO cambia
      const restDetail = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${owner.token}`)
        .expect(200);
      const restBody = record(restDetail.body);
      expect(restBody["foodAmountCop"]).toBe(38000);
      for (const courierOnlyKey of [
        "restaurantName",
        "pickupAddress",
        "restaurantPhone",
        "pickupLongitude",
        "pickupLatitude",
        "dropoffLongitude",
        "dropoffLatitude",
      ]) {
        expect(courierOnlyKey in restBody).toBe(false);
      }

      // 3. En ARRIVING_PICKUP y AT_PICKUP siguen presentes restaurantPhone y coords de recogida
      await request(server())
        .post(`/v1/orders/${orderId}/arrive-pickup`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(201);
      await request(server())
        .post(`/v1/orders/${orderId}/at-pickup`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(201);
      const atPickupDetail = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      expect(record(atPickupDetail.body)["restaurantPhone"]).toBe("+573009990056");
      expect(Number(record(atPickupDetail.body)["pickupLatitude"])).toBeCloseTo(4.9655, 4);

      // 4. Al pasar a PICKED_UP: desaparecen restaurantPhone y coords de recogida; siguen customerPhone y coords de entrega; cancelar devuelve 422
      await db.query(`UPDATE orders SET status = 'PICKED_UP', "pickedUpAt" = now() WHERE id = $1`, [
        orderId,
      ]);
      const pickedUpDetail = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      const pickedUpBody = record(pickedUpDetail.body);
      expect(pickedUpBody["restaurantName"]).toBe("Asadero Tocancipá 056");
      expect(pickedUpBody["customerPhone"]).toBe("+573105550056");
      expect(Number(pickedUpBody["dropoffLongitude"])).toBeCloseTo(-73.9185, 4);
      expect(Number(pickedUpBody["dropoffLatitude"])).toBeCloseTo(4.9712, 4);
      expect("restaurantPhone" in pickedUpBody).toBe(false);
      expect("pickupLongitude" in pickedUpBody).toBe(false);
      expect("pickupLatitude" in pickedUpBody).toBe(false);

      await request(server())
        .post(`/v1/orders/${orderId}/cancel`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .send({ reason: "Ya lo recogí" })
        .expect(422);

      // 5. En estado terminal DELIVERED: sin teléfonos ni coordenadas
      await db.query(
        `UPDATE orders SET status = 'DELIVERED', "deliveredAt" = now() WHERE id = $1`,
        [orderId],
      );
      const deliveredDetail = await request(server())
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      const deliveredBody = record(deliveredDetail.body);
      for (const secretKey of [
        "restaurantPhone",
        "customerPhone",
        "pickupLongitude",
        "pickupLatitude",
        "dropoffLongitude",
        "dropoffLatitude",
      ]) {
        expect(secretKey in deliveredBody).toBe(false);
      }

      // 6. Cancelación por el domiciliario en ACCEPTED -> CANCELLED_COURIER (estado terminal sin teléfonos ni coordenadas)
      const draft2 = await request(server())
        .post("/v1/orders")
        .set("Authorization", `Bearer ${owner.token}`)
        .send({
          branchId,
          foodAmountCop: 22000,
          deliveryFeeCop: 5500,
          paymentMethod: "NEQUI",
        })
        .expect(201);
      const order2Id = String(record(draft2.body)["id"]);
      await db.query(
        `UPDATE orders
         SET status = 'ACCEPTED',
             "assignedCourierId" = $2,
             "customerName" = 'Pedro Ficticio',
             "customerPhoneE164" = '+573114445566',
             "dropoffAddress" = 'Barrio El Porvenir',
             "pickupLocation" = (SELECT location FROM branches WHERE id = $3),
             "dropoffLocation" = ST_SetSRID(ST_MakePoint(-73.915, 4.968), 4326)::geography,
             "acceptedAt" = now(),
             "updatedAt" = now()
         WHERE id = $1`,
        [order2Id, courier1Id, branchId],
      );

      const cancelRes = await request(server())
        .post(`/v1/orders/${order2Id}/cancel`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .send({ reason: "Pinchazo en la moto antes de recoger" })
        .expect(201);
      expect(record(cancelRes.body)["status"]).toBe("CANCELLED_COURIER");

      const cancelledDetail = await request(server())
        .get(`/v1/orders/${order2Id}`)
        .set("Authorization", `Bearer ${assigned.token}`)
        .expect(200);
      for (const secretKey of [
        "restaurantPhone",
        "customerPhone",
        "pickupLongitude",
        "pickupLatitude",
        "dropoffLongitude",
        "dropoffLatitude",
      ]) {
        expect(secretKey in record(cancelledDetail.body)).toBe(false);
      }
    } finally {
      await db.end();
    }
  }, 240_000);
});

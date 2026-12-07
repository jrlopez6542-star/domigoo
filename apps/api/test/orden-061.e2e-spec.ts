// ORDEN 061 — Vehículos bicicleta y eléctrico: migración, CHECKs, API, verificación y candidatos PostGIS.
// Todos los datos son ficticios (.invalid).
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { GeoRepository } from "../src/geo/geo.repository.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";
import { registerSetupSuperadmin } from "./setup-superadmin.js";
import { testEnv } from "./test-env.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";
const pdf = Buffer.from("%PDF-1.4\n% documento sintetico orden 061\n%%EOF\n");
const motoDocs = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
];
const nonMotorDocs = ["NATIONAL_ID", "PROFILE_PHOTO", "VEHICLE_PHOTO"];

// Parque Principal de Tocancipá y desplazamientos verificados en metros sobre el mismo meridiano.
// 1° de latitud ≈ 111.1 km -> 0.009° ≈ 1.0 km, 0.0135° ≈ 1.5 km, 0.018° ≈ 2.0 km, 0.027° ≈ 3.0 km, 0.0315° ≈ 3.5 km.
const branchPoint = { longitude: -73.9132, latitude: 4.9655 };
const point1Km = { longitude: -73.9132, latitude: 4.9745 };
const point15Km = { longitude: -73.9132, latitude: 4.979 };
const point2Km = { longitude: -73.9132, latitude: 4.9835 };
const point3Km = { longitude: -73.9132, latitude: 4.9925 };
const point35Km = { longitude: -73.9132, latitude: 4.997 };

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

async function createReviewer(email: string): Promise<string> {
  const token = await register(email);
  const pool = new Pool({ connectionString: databaseUrl });
  const user = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
  await pool.query(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     VALUES ($1, 'Revisor 061', 'REVIEWER', now(), now())`,
    [user.rows[0]?.id],
  );
  await pool.end();
  return token;
}

async function setupCourierBase(
  email: string,
  documentNumber: string,
  docLegalId: string,
): Promise<{ token: string; courierId: string }> {
  const token = await register(email);
  await request(server())
    .post("/v1/consents")
    .set("Authorization", `Bearer ${token}`)
    .send({
      legalDocumentId: docLegalId,
      purpose: "DOCUMENT_STORAGE",
      channel: "MOBILE",
    })
    .expect(201);
  const created = await request(server())
    .post("/v1/couriers")
    .set("Authorization", `Bearer ${token}`)
    .send({
      documentType: "CC",
      documentNumber,
      firstName: "Domiciliario",
      lastName: "Prueba",
    })
    .expect(201);
  return { token, courierId: String(record(created.body)["id"]) };
}

async function uploadDocs(token: string, types: readonly string[]): Promise<void> {
  for (const type of types) {
    await request(server())
      .post("/v1/couriers/me/documents")
      .set("Authorization", `Bearer ${token}`)
      .field("type", type)
      .attach("file", pdf, { filename: `${type}.pdf`, contentType: "application/pdf" })
      .expect(201);
  }
}

async function approveAndLocate(input: {
  email: string;
  documentNumber: string;
  docLegalId: string;
  geoLegalId: string;
  reviewer: string;
  vehicle:
    | { type: "MOTORCYCLE"; plate: string; soatExpiresOn: string; techExpiresOn: string }
    | { type: "BICYCLE" | "ELECTRIC" };
  point: { longitude: number; latitude: number };
}): Promise<{ token: string; courierId: string }> {
  const { token, courierId } = await setupCourierBase(
    input.email,
    input.documentNumber,
    input.docLegalId,
  );
  await request(server())
    .post("/v1/couriers/me/vehicle")
    .set("Authorization", `Bearer ${token}`)
    .send(input.vehicle)
    .expect(201);
  await uploadDocs(token, input.vehicle.type === "MOTORCYCLE" ? motoDocs : nonMotorDocs);
  const submitted = await request(server())
    .post("/v1/couriers/me/verification-cases")
    .set("Authorization", `Bearer ${token}`)
    .expect(201);
  expect(record(submitted.body)["status"]).toBe("PENDING_HUMAN");
  await request(server())
    .post(`/v1/admin/verification-cases/${String(record(submitted.body)["id"])}/decision`)
    .set("Authorization", `Bearer ${input.reviewer}`)
    .send({ outcome: "APPROVED", reasonCode: "OK_061", comment: "Expediente verificado" })
    .expect(201);
  await request(server())
    .post("/v1/consents")
    .set("Authorization", `Bearer ${token}`)
    .send({
      legalDocumentId: input.geoLegalId,
      purpose: "GEOLOCATION",
      channel: "MOBILE",
    })
    .expect(201);
  await request(server())
    .post("/v1/couriers/me/availability")
    .set("Authorization", `Bearer ${token}`)
    .send({ state: "AVAILABLE" })
    .expect(201);
  await request(server())
    .post("/v1/couriers/me/location")
    .set("Authorization", `Bearer ${token}`)
    .send(input.point)
    .expect(201);
  return { token, courierId };
}

describe("ORDEN 061 — vehículos bicicleta y eléctrico (DB CHECKs, API, verificación y candidatos)", () => {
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

  it("CHECKs SQL rechazan combinaciones inválidas y permiten múltiples vehículos no-moto sin placa", async () => {
    const setupSuperadmin = await registerSetupSuperadmin(
      server(),
      databaseUrl,
      "super-checks-061@example.invalid",
    );
    const docLegal = await request(server())
      .post("/v1/legal-documents")
      .set("Authorization", `Bearer ${setupSuperadmin}`)
      .send({
        kind: "DOCUMENT_PROCESSING",
        version: "2026-061-chk",
        content: "Documento sintetico 061",
        status: "PUBLISHED",
      })
      .expect(201);
    const docLegalId = String(record(docLegal.body)["id"]);
    const c1 = await setupCourierBase("chk1-061@example.invalid", "9100000611", docLegalId);
    const c2 = await setupCourierBase("chk2-061@example.invalid", "9100000612", docLegalId);

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      // Enum VehicleType completo
      const labels = await pool.query<{ enumlabel: string }>(
        `SELECT e.enumlabel FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = 'VehicleType'
         ORDER BY e.enumsortorder`,
      );
      expect(labels.rows.map((r) => r.enumlabel)).toEqual(["MOTORCYCLE", "BICYCLE", "ELECTRIC"]);

      // CHECK: MOTORCYCLE sin placa -> 23514
      await expect(
        pool.query(
          `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, 'MOTORCYCLE', NULL, '2027-06-01', '2027-06-01', 'ACTIVE', now(), now())`,
          [c1.courierId],
        ),
      ).rejects.toMatchObject({ code: "23514" });

      // CHECK: BICYCLE con placa -> 23514
      await expect(
        pool.query(
          `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, 'BICYCLE', 'BIC123', NULL, NULL, 'ACTIVE', now(), now())`,
          [c1.courierId],
        ),
      ).rejects.toMatchObject({ code: "23514" });

      // CHECK: ELECTRIC con soatExpiresOn -> 23514
      await expect(
        pool.query(
          `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, 'ELECTRIC', NULL, '2027-06-01', NULL, 'ACTIVE', now(), now())`,
          [c1.courierId],
        ),
      ).rejects.toMatchObject({ code: "23514" });

      // Dos vehículos sin placa (BICYCLE y ELECTRIC) coexisten sin conflicto UNIQUE
      await pool.query(
        `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'BICYCLE', NULL, NULL, NULL, 'ACTIVE', now(), now())`,
        [c1.courierId],
      );
      await pool.query(
        `INSERT INTO vehicles (id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", status, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'ELECTRIC', NULL, NULL, NULL, 'ACTIVE', now(), now())`,
        [c2.courierId],
      );

      // CHECK: operations_policies.nonMotorOfferRadiusMeters <= 0 -> 23514
      await expect(
        pool.query(
          `INSERT INTO operations_policies (
             id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
             "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds",
             "nonMotorOfferRadiusMeters", "createdAt"
           ) VALUES (gen_random_uuid(), 'Invalida 061', 'DRAFT', 3000, 180, 180, 900, 5, 120, 0, now())`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await pool.end();
    }
  });

  it("API de vehículo y verificación: bici con placa -> 422, cambio antes de aprobar limpia campos, bici con 3 docs pasa y cambio tras APPROVED -> 422", async () => {
    const setupSuperadmin = await registerSetupSuperadmin(
      server(),
      databaseUrl,
      "super-api-061@example.invalid",
    );
    const reviewer = await createReviewer("revisor-api-061@example.invalid");
    const docLegal = await request(server())
      .post("/v1/legal-documents")
      .set("Authorization", `Bearer ${setupSuperadmin}`)
      .send({
        kind: "DOCUMENT_PROCESSING",
        version: "2026-061-api",
        content: "Documento sintetico api 061",
        status: "PUBLISHED",
      })
      .expect(201);
    const docLegalId = String(record(docLegal.body)["id"]);

    const { token, courierId } = await setupCourierBase(
      "bici-flujo-061@example.invalid",
      "9100000613",
      docLegalId,
    );

    // 1) Bici con placa -> 422 claro
    const badBike = await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "BICYCLE", plate: "ABC12D" })
      .expect(422);
    expect(String(record(badBike.body)["message"])).toContain("placa");

    // 2) Primero registra moto, luego cambia a bicicleta antes de aprobar -> limpia plate/SOAT/técnico
    const motoRes = await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "MOTORCYCLE",
        plate: "abc-61d",
        soatExpiresOn: "2027-06-01",
        techExpiresOn: "2027-06-01",
      })
      .expect(201);
    expect(record(motoRes.body)["type"]).toBe("MOTORCYCLE");
    expect(record(motoRes.body)["plate"]).toBe("ABC61D");

    const bikeRes = await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "BICYCLE" })
      .expect(201);
    expect(record(bikeRes.body)["type"]).toBe("BICYCLE");
    expect(record(bikeRes.body)["plate"]).toBeNull();

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const vehRow = await pool.query<{
        type: string;
        plate: string | null;
        soatExpiresOn: Date | null;
        techExpiresOn: Date | null;
      }>(
        `SELECT type::text AS type, plate, "soatExpiresOn", "techExpiresOn"
         FROM vehicles WHERE "courierId" = $1`,
        [courierId],
      );
      expect(vehRow.rows[0]).toEqual({
        type: "BICYCLE",
        plate: null,
        soatExpiresOn: null,
        techExpiresOn: null,
      });

      // 3) Falta VEHICLE_PHOTO -> NEEDS_CHANGES (REQUIRED_DOCUMENTS)
      await uploadDocs(token, ["NATIONAL_ID", "PROFILE_PHOTO"]);
      const incomplete = await request(server())
        .post("/v1/couriers/me/verification-cases")
        .set("Authorization", `Bearer ${token}`)
        .expect(201);
      expect(record(incomplete.body)["status"]).toBe("NEEDS_CHANGES");

      // 4) Sube VEHICLE_PHOTO (solo 3 documentos) -> PENDING_HUMAN con VEHICLE_TYPE_ALLOWED PASS y moto NOT_APPLICABLE
      await uploadDocs(token, ["VEHICLE_PHOTO"]);
      const ready = await request(server())
        .post("/v1/couriers/me/verification-cases")
        .set("Authorization", `Bearer ${token}`)
        .expect(201);
      expect(record(ready.body)["status"]).toBe("PENDING_HUMAN");

      const checks = await pool.query<{ code: string; outcome: string }>(
        `SELECT code, outcome::text AS outcome
         FROM verification_checks
         WHERE "caseId" = $1`,
        [record(ready.body)["id"]],
      );
      const map = Object.fromEntries(checks.rows.map((r) => [r.code, r.outcome]));
      expect(map["REQUIRED_DOCUMENTS"]).toBe("PASS");
      expect(map["VEHICLE_TYPE_ALLOWED"]).toBe("PASS");
      expect(map["PLATE_UNIQUE"]).toBe("NOT_APPLICABLE");
      expect(map["SOAT_VALID"]).toBe("NOT_APPLICABLE");
      expect(map["TECH_VALID"]).toBe("NOT_APPLICABLE");
      expect(map["VEHICLE_MOTORCYCLE"]).toBeUndefined();

      // 5) Revisor aprueba el caso -> APPROVED
      await request(server())
        .post(`/v1/admin/verification-cases/${String(record(ready.body)["id"])}/decision`)
        .set("Authorization", `Bearer ${reviewer}`)
        .send({ outcome: "APPROVED", reasonCode: "BICI_OK", comment: "Aprobado en bicicleta" })
        .expect(201);

      // 6) Ya APPROVED, intentar cambiar de tipo -> 422 con mensaje exacto
      const locked = await request(server())
        .post("/v1/couriers/me/vehicle")
        .set("Authorization", `Bearer ${token}`)
        .send({ type: "ELECTRIC" })
        .expect(422);
      expect(record(locked.body)["message"]).toBe("Para cambiar de vehículo contacta a DOMIGOO");
    } finally {
      await pool.end();
    }
  });

  it("Candidatos PostGIS: excluye eléctrico histórico aunque esté disponible y aprobado; conserva radios de moto y bicicleta", async () => {
    const setupSuperadmin = await registerSetupSuperadmin(
      server(),
      databaseUrl,
      "super-geo-061@example.invalid",
    );
    const owner = await register("dueno-geo-061@example.invalid");
    const reviewer = await createReviewer("revisor-geo-061@example.invalid");

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      await pool.query(
        `UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`,
      );
      await pool.query(
        `INSERT INTO operations_policies (
           id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
           "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds",
           "waveIntervalSeconds", "radiusGrowthMeters", "maxRadiusMeters",
           "nonMotorOfferRadiusMeters", "publishedAt", "createdAt"
         ) VALUES (
           gen_random_uuid(), 'Politica 061 6km', 'PUBLISHED', 6000, 180, 180, 900, 10, 120, 180, 1500, 8000, 2500, now(), now()
         )`,
      );
    } finally {
      await pool.end();
    }

    const docLegal = await request(server())
      .post("/v1/legal-documents")
      .set("Authorization", `Bearer ${setupSuperadmin}`)
      .send({
        kind: "DOCUMENT_PROCESSING",
        version: "2026-061-geo-doc",
        content: "Documento sintetico geo 061",
        status: "PUBLISHED",
      })
      .expect(201);
    const geoLegal = await request(server())
      .post("/v1/legal-documents")
      .set("Authorization", `Bearer ${setupSuperadmin}`)
      .send({
        kind: "GEOLOCATION_CONSENT",
        version: "2026-061-geo-gps",
        content: "Consentimiento gps sintetico 061",
        status: "PUBLISHED",
      })
      .expect(201);
    const docLegalId = String(record(docLegal.body)["id"]);
    const geoLegalId = String(record(geoLegal.body)["id"]);

    const site = await request(server())
      .post("/v1/restaurants")
      .set("Authorization", `Bearer ${owner}`)
      .send({
        legalName: "Restaurante Geo 061 SAS",
        tradeName: "Local Geo 061",
        nit: "900000610",
        email: "local-geo-061@example.invalid",
        phoneE164: "+573001110610",
        establishmentName: "Sede 061",
        branchName: "Principal",
        addressLine: "Calle 6 # 5-10, Tocancipa",
        ...branchPoint,
      })
      .expect(201);
    const branchId = String(record(site.body)["branchId"]);

    const biciNear = await approveAndLocate({
      email: "bici-cerca-061@example.invalid",
      documentNumber: "9100000621",
      docLegalId,
      geoLegalId,
      reviewer,
      vehicle: { type: "BICYCLE" },
      point: point15Km,
    });
    const electricNear = await approveAndLocate({
      email: "elec-cerca-061@example.invalid",
      documentNumber: "9100000622",
      docLegalId,
      geoLegalId,
      reviewer,
      vehicle: { type: "BICYCLE" },
      point: point2Km,
    });
    const biciFar = await approveAndLocate({
      email: "bici-lejos-061@example.invalid",
      documentNumber: "9100000623",
      docLegalId,
      geoLegalId,
      reviewer,
      vehicle: { type: "BICYCLE" },
      point: point3Km,
    });
    const motoFar = await approveAndLocate({
      email: "moto-lejos-061@example.invalid",
      documentNumber: "9100000624",
      docLegalId,
      geoLegalId,
      reviewer,
      vehicle: {
        type: "MOTORCYCLE",
        plate: "MTO61F",
        soatExpiresOn: "2027-06-01",
        techExpiresOn: "2027-06-01",
      },
      point: point35Km,
    });
    const biciNoDocs = await approveAndLocate({
      email: "bici-sindocs-061@example.invalid",
      documentNumber: "9100000625",
      docLegalId,
      geoLegalId,
      reviewer,
      vehicle: { type: "BICYCLE" },
      point: point1Km,
    });

    // Vencemos/rechazamos la foto del vehículo de biciNoDocs para simular falta de documento vigente
    const pool2 = new Pool({ connectionString: databaseUrl });
    try {
      // Simula expediente ELECTRIC aprobado con las reglas anteriores, no otorga aprobación nueva.
      await pool2.query(`UPDATE vehicles SET type = 'ELECTRIC' WHERE "courierId" = $1`, [
        electricNear.courierId,
      ]);
      await pool2.query(
        `UPDATE courier_documents SET status = 'EXPIRED'
         WHERE "courierId" = $1 AND type = 'VEHICLE_PHOTO'`,
        [biciNoDocs.courierId],
      );
    } finally {
      await pool2.end();
    }

    // Consulta HTTP con oleada de 6 km (6000 m):
    // - biciNear (~1.5 km) entra; electricNear (~2.0 km) no entra aunque esté aprobado con reglas históricas
    // - motoFar (~3.5 km) SÍ entra (<= 6 km)
    // - biciFar (~3.0 km) NO entra (tope 2.5 km aunque oleada sea 6 km)
    // - biciNoDocs (~1.0 km) NO entra (le falta VEHICLE_PHOTO ACCEPTED)
    const candidatesRes = await request(server())
      .get(`/v1/branches/${branchId}/couriers?radiusMeters=6000`)
      .set("Authorization", `Bearer ${owner}`)
      .expect(200);
    const candidates = candidatesRes.body as Array<{
      courierId: string;
      displayName: string;
      vehicleType: string;
      distanceBucketMeters: number;
    }>;
    const ids = candidates.map((row) => row.courierId);
    expect(candidates.map((row) => row.vehicleType)).toEqual(["BICYCLE", "MOTORCYCLE"]);
    for (const row of candidates) {
      expect(Object.keys(row).sort()).toEqual(
        ["courierId", "displayName", "vehicleType", "distanceBucketMeters"].sort(),
      );
      expect(row.displayName).toMatch(/^\S+ \p{L}\.$/u);
      expect(row.distanceBucketMeters % 100).toBe(0);
    }
    expect(ids).toEqual([biciNear.courierId, motoFar.courierId]);
    expect(ids).not.toContain(biciFar.courierId);
    expect(ids).not.toContain(biciNoDocs.courierId);

    // isEligible debe ser 100% coherente con CANDIDATE_SQL
    if (currentApp === undefined) {
      throw new Error("La aplicación no arrancó");
    }
    const geo = currentApp.get(GeoRepository);
    expect(await geo.isEligible(branchId, biciNear.courierId, 6000)).toBe(true);
    expect(await geo.isEligible(branchId, electricNear.courierId, 6000)).toBe(false);
    expect(await geo.isEligible(branchId, motoFar.courierId, 6000)).toBe(true);
    expect(await geo.isEligible(branchId, biciFar.courierId, 6000)).toBe(false);
    expect(await geo.isEligible(branchId, biciNoDocs.courierId, 6000)).toBe(false);

    // Con radio de oleada menor que el tope no-moto (1000 m < 2500 m), biciNear a ~1.5 km NO entra (LEAST(1000, 2500) = 1000)
    expect(await geo.isEligible(branchId, biciNear.courierId, 1000)).toBe(false);
  });

  it("ORDEN 062c: bloquea cambiar tipo de vehículo con 422 mientras hay caso de verificación abierto y lo permite sin caso abierto ni aprobación", async () => {
    const setupSuperadmin = await registerSetupSuperadmin(
      server(),
      databaseUrl,
      "super-lock-062c@example.invalid",
    );
    const reviewer = await createReviewer("revisor-lock-062c@example.invalid");
    const docLegal = await request(server())
      .post("/v1/legal-documents")
      .set("Authorization", `Bearer ${setupSuperadmin}`)
      .send({
        kind: "DOCUMENT_PROCESSING",
        version: "2026-062c-doc",
        content: "Documento sintetico 062c",
        status: "PUBLISHED",
      })
      .expect(201);
    const docLegalId = String(record(docLegal.body)["id"]);

    const { token } = await setupCourierBase(
      "moto-abierto-062c@example.invalid",
      "9100000629",
      docLegalId,
    );

    // 1) Sin caso abierto y sin aprobar: registra moto y puede cambiar libremente antes de enviar
    await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({
        type: "MOTORCYCLE",
        plate: "MTO62C",
        soatExpiresOn: "2027-06-01",
        techExpiresOn: "2027-06-01",
      })
      .expect(201);
    await uploadDocs(token, motoDocs);

    // 2) Abre caso de verificación -> pasa a PENDING_HUMAN / PENDING_VERIFICATION
    const submitted = await request(server())
      .post("/v1/couriers/me/verification-cases")
      .set("Authorization", `Bearer ${token}`)
      .expect(201);
    expect(record(submitted.body)["status"]).toBe("PENDING_HUMAN");

    // 3) Mientras el caso está abierto, intentar cambiar de moto a bicicleta -> 422 exacto
    const blocked = await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "BICYCLE" })
      .expect(422);
    expect(record(blocked.body)["message"]).toBe("Para cambiar de vehículo contacta a DOMIGOO");

    // 4) Revisor devuelve NEEDS_CHANGES (ya no hay caso abierto ni está APPROVED) -> vuelve a permitirse el cambio
    await request(server())
      .post(`/v1/admin/verification-cases/${String(record(submitted.body)["id"])}/decision`)
      .set("Authorization", `Bearer ${reviewer}`)
      .send({
        outcome: "NEEDS_CHANGES",
        reasonCode: "AJUSTE_062C",
        comment: "Solicita ajustar tipo de vehículo",
      })
      .expect(201);

    const switched = await request(server())
      .post("/v1/couriers/me/vehicle")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "BICYCLE" })
      .expect(201);
    expect(record(switched.body)["type"]).toBe("BICYCLE");
    expect(record(switched.body)["plate"]).toBeNull();
  });
});

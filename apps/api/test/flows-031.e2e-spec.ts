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
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";
const polygon =
  "SRID=4326;MULTIPOLYGON(((-73.95 4.94,-73.88 4.94,-73.88 4.99,-73.95 4.99,-73.95 4.94)))";
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const documentTypes = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
] as const;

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
  const first = Array.isArray(raw) ? String(raw[0] ?? "") : "";
  expect(first).toContain("domigoo_session=");
  return first;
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

async function registerAdmin(
  pool: Pool,
  email: string,
  role: PlatformRole,
): Promise<{ userId: string; cookie: string }> {
  const res = await request(server())
    .post("/v1/auth/register")
    .send({
      email,
      password,
      client: "ADMIN",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  const cookie = sessionCookie(res.headers);
  const inserted = await pool.query<{ userId: string }>(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     SELECT id, $2, $3::"PlatformRole", now(), now()
     FROM users WHERE email = $1
     RETURNING "userId"`,
    [email, `Admin ${role} 031`, role],
  );
  const userId = inserted.rows[0]?.userId;
  if (userId === undefined) {
    throw new Error(`No se pudo crear admin_profiles para ${role}`);
  }
  return { userId, cookie };
}

async function createSubmittedRestaurant(
  ownerCookie: string,
  suffix: string,
): Promise<{ restaurantId: string; branchId: string }> {
  const site = await request(server())
    .post("/v1/restaurants")
    .set("Cookie", ownerCookie)
    .send({
      legalName: `Razon 031 ${suffix}`,
      tradeName: `Comercio 031 ${suffix}`,
      nit: `900031${suffix}`,
      email: `local-031-${suffix}@example.invalid`,
      phoneE164: `+573001310${suffix}`,
      establishmentName: `Sede 031 ${suffix}`,
      branchName: "Principal",
      addressLine: `Calle 31 # 4-${suffix}`,
      longitude: -73.9132,
      latitude: 4.9655,
    })
    .expect(201);
  const restaurantId = String(record(site.body)["id"]);
  const branchId = String(record(site.body)["branchId"]);

  await request(server())
    .put(`/v1/branches/${branchId}/hours`)
    .set("Cookie", ownerCookie)
    .send({ slots: [{ weekday: 1, opensMinute: 480, closesMinute: 1200 }] })
    .expect(200);
  await request(server())
    .post(`/v1/branches/${branchId}/activate`)
    .set("Cookie", ownerCookie)
    .expect(201);
  await request(server())
    .post(`/v1/restaurants/${restaurantId}/submit`)
    .set("Cookie", ownerCookie)
    .expect(201);

  return { restaurantId, branchId };
}

async function submitVerificationCaseForCourier(
  email: string,
  documentNumber: string,
  plate: string,
  docLegalId: string,
): Promise<{ courierId: string; caseId: string; token: string }> {
  const reg = await request(server())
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
  const token = String(record(reg.body)["token"]);

  await request(server())
    .post("/v1/consents")
    .set("Authorization", `Bearer ${token}`)
    .send({ legalDocumentId: docLegalId, purpose: "DOCUMENT_STORAGE", channel: "MOBILE" })
    .expect(201);

  const created = await request(server())
    .post("/v1/couriers")
    .set("Authorization", `Bearer ${token}`)
    .send({
      documentType: "CC",
      documentNumber,
      firstName: "Domiciliario",
      lastName: "Prueba031",
    })
    .expect(201);
  const courierId = String(record(created.body)["id"]);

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
    .send({ plate, soatExpiresOn: "2028-04-01", techExpiresOn: "2028-08-01" })
    .expect(201);
  const vCaseRes = await request(server())
    .post("/v1/couriers/me/verification-cases")
    .set("Authorization", `Bearer ${token}`)
    .expect(201);

  return { courierId, caseId: String(record(vCaseRes.body)["id"]), token };
}

function expectForbiddenRole(body: unknown): void {
  expect(record(body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
}

describe("matriz conservadora de roles admin SUPERADMIN/OPERATIONS/SECURITY/REVIEWER + D08a (ORDEN 031)", () => {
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

  it("aplica la matriz completa por endpoint: permitidos OK y roles no autorizados -> 403 ADMIN_ROLE_FORBIDDEN (y 404 en PATCH /v1/admin/profiles/:userId)", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const superadmin = await registerAdmin(pool, "super-031@example.invalid", "SUPERADMIN");
      const operations = await registerAdmin(pool, "ops-031@example.invalid", "OPERATIONS");
      const security = await registerAdmin(pool, "sec-031@example.invalid", "SECURITY");
      const reviewer = await registerAdmin(pool, "rev-031@example.invalid", "REVIEWER");
      const targetAdmin = await registerAdmin(pool, "target-031@example.invalid", "REVIEWER");

      const ownerRes = await request(server())
        .post("/v1/auth/register")
        .send({
          email: "owner-031@example.invalid",
          password,
          client: "WEB",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
          },
        })
        .expect(201);
      const ownerCookie = sessionCookie(ownerRes.headers);

      // 1) GET /v1/admin/me -> los 4 roles admin reciben 200 con su rol; no-admin -> 404
      for (const [admin, role] of [
        [superadmin, "SUPERADMIN"],
        [operations, "OPERATIONS"],
        [security, "SECURITY"],
        [reviewer, "REVIEWER"],
      ] as const) {
        const res = await request(server())
          .get("/v1/admin/me")
          .set("Cookie", admin.cookie)
          .expect(200);
        expect(res.body).toEqual({ role });
      }
      await request(server()).get("/v1/admin/me").set("Cookie", ownerCookie).expect(404);

      // 2) PATCH /v1/admin/profiles/:userId -> solo SUPERADMIN; otros admin conservan 404 por diseño
      for (const denied of [operations, security, reviewer]) {
        await request(server())
          .patch(`/v1/admin/profiles/${targetAdmin.userId}`)
          .set("Cookie", denied.cookie)
          .send({ role: "OPERATIONS" })
          .expect(404);
      }
      const roleChanged = await request(server())
        .patch(`/v1/admin/profiles/${targetAdmin.userId}`)
        .set("Cookie", superadmin.cookie)
        .send({ role: "OPERATIONS" })
        .expect(200);
      expect(roleChanged.body).toEqual({ role: "OPERATIONS" });

      // 3) POST /v1/legal-documents (D08a) -> SOLO SUPERADMIN; OPERATIONS/SECURITY/REVIEWER -> 403
      for (const [denied, tag] of [
        [operations, "ops"],
        [security, "sec"],
        [reviewer, "rev"],
      ] as const) {
        const res = await request(server())
          .post("/v1/legal-documents")
          .set("Cookie", denied.cookie)
          .send({
            kind: "TERMS",
            version: `2026-031-${tag}`,
            content: `Documento bloqueado ${tag}`,
            status: "PUBLISHED",
          })
          .expect(403);
        expectForbiddenRole(res.body);
      }
      const legalDocRes = await request(server())
        .post("/v1/legal-documents")
        .set("Cookie", superadmin.cookie)
        .send({
          kind: "DOCUMENT_PROCESSING",
          version: "2026-031-super",
          content: "Documento tratamiento datos 031",
          status: "PUBLISHED",
        })
        .expect(201);
      const docLegalId = String(record(legalDocRes.body)["id"]);

      // 4) Tarifas (/v1/admin/tariffs/*) -> SUPERADMIN y OPERATIONS OK (incluye publish por OPERATIONS); SECURITY y REVIEWER -> 403
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/tariffs/versions")
          .set("Cookie", denied.cookie)
          .send({ name: "Tarifa denegada" })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      const vSuper = await request(server())
        .post("/v1/admin/tariffs/versions")
        .set("Cookie", superadmin.cookie)
        .send({ name: "Tarifa 031 Super" })
        .expect(201);
      const vSuperId = String(record(vSuper.body)["id"]);
      const vOps = await request(server())
        .post("/v1/admin/tariffs/versions")
        .set("Cookie", operations.cookie)
        .send({ name: "Tarifa 031 Ops" })
        .expect(201);
      const vOpsId = String(record(vOps.body)["id"]);

      for (const denied of [security, reviewer]) {
        const z = await request(server())
          .post("/v1/admin/tariffs/zones")
          .set("Cookie", denied.cookie)
          .send({
            versionId: vOpsId,
            code: "Z_DENIED",
            name: "Zona denegada",
            polygonWkt: polygon,
            priority: 1,
          })
          .expect(403);
        expectForbiddenRole(z.body);
      }
      await request(server())
        .post("/v1/admin/tariffs/zones")
        .set("Cookie", superadmin.cookie)
        .send({
          versionId: vSuperId,
          code: "Z_SUPER_031",
          name: "Zona Super",
          polygonWkt: polygon,
          priority: 1,
        })
        .expect(201);
      await request(server())
        .post("/v1/admin/tariffs/zones")
        .set("Cookie", operations.cookie)
        .send({
          versionId: vOpsId,
          code: "Z_OPS_031",
          name: "Zona Ops",
          polygonWkt: polygon,
          priority: 1,
        })
        .expect(201);

      const baseRule = {
        zoneId: null,
        baseFeeCop: 6000,
        perKmCop: 0,
        minimumFeeCop: 0,
        nightMultiplierBps: 10000,
        nightStartsMinute: 0,
        nightEndsMinute: 0,
      };
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/tariffs/rules")
          .set("Cookie", denied.cookie)
          .send({ versionId: vOpsId, ...baseRule })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/tariffs/rules")
        .set("Cookie", superadmin.cookie)
        .send({ versionId: vSuperId, ...baseRule })
        .expect(201);
      await request(server())
        .post("/v1/admin/tariffs/rules")
        .set("Cookie", operations.cookie)
        .send({ versionId: vOpsId, ...baseRule })
        .expect(201);

      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/tariffs/publish")
          .set("Cookie", denied.cookie)
          .send({ versionId: vOpsId })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/tariffs/publish")
        .set("Cookie", superadmin.cookie)
        .send({ versionId: vSuperId })
        .expect(201);
      await request(server())
        .post("/v1/admin/tariffs/publish")
        .set("Cookie", operations.cookie)
        .send({ versionId: vOpsId })
        .expect(201);

      const quotePayload = {
        origin: { longitude: -73.9132, latitude: 4.9655 },
        destination: { longitude: -73.92, latitude: 4.97 },
        at: "2026-11-30T15:00:00Z",
      };
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/tariffs/quote")
          .set("Cookie", denied.cookie)
          .send(quotePayload)
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/tariffs/quote")
        .set("Cookie", superadmin.cookie)
        .send(quotePayload)
        .expect(201);
      await request(server())
        .post("/v1/admin/tariffs/quote")
        .set("Cookie", operations.cookie)
        .send(quotePayload)
        .expect(201);

      // 5) Políticas (/v1/admin/policies*) -> SUPERADMIN y OPERATIONS OK; SECURITY y REVIEWER -> 403
      const policyDraft = {
        name: "Politica 031",
        offerRadiusMeters: 3000,
        directOfferTtlSeconds: 120,
        openOfferTtlSeconds: 120,
        seekingTtlSeconds: 600,
        maxOffersPerWave: 4,
        locationFreshnessSeconds: 120,
      };
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/policies")
          .set("Cookie", denied.cookie)
          .send(policyDraft)
          .expect(403);
        expectForbiddenRole(r.body);
      }
      const pSuper = await request(server())
        .post("/v1/admin/policies")
        .set("Cookie", superadmin.cookie)
        .send({ ...policyDraft, name: "Politica 031 Super" })
        .expect(201);
      const pOps = await request(server())
        .post("/v1/admin/policies")
        .set("Cookie", operations.cookie)
        .send({ ...policyDraft, name: "Politica 031 Ops" })
        .expect(201);
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/policies/publish")
          .set("Cookie", denied.cookie)
          .send({ id: String(record(pOps.body)["id"]) })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/policies/publish")
        .set("Cookie", superadmin.cookie)
        .send({ id: String(record(pSuper.body)["id"]) })
        .expect(201);
      await request(server())
        .post("/v1/admin/policies/publish")
        .set("Cookie", operations.cookie)
        .send({ id: String(record(pOps.body)["id"]) })
        .expect(201);

      // 6) Activación de restaurantes, planes, suscripciones y declaraciones
      const restSuper = await createSubmittedRestaurant(ownerCookie, "201");
      const restOps = await createSubmittedRestaurant(ownerCookie, "202");

      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post(`/v1/admin/restaurants/${restSuper.restaurantId}/activate`)
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post(`/v1/admin/restaurants/${restSuper.restaurantId}/activate`)
        .set("Cookie", superadmin.cookie)
        .expect(201);
      await request(server())
        .post(`/v1/admin/restaurants/${restOps.restaurantId}/activate`)
        .set("Cookie", operations.cookie)
        .expect(201);

      const planPayload = {
        priceCop: 50000,
        periodDays: 30,
        trialDays: 14,
        maxBranches: 2,
        maxConcurrentOrders: 5,
      };
      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/plans")
          .set("Cookie", denied.cookie)
          .send({ code: "PLAN_031_DENY", name: "Plan Denegado", ...planPayload })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      const planSuper = await request(server())
        .post("/v1/admin/plans")
        .set("Cookie", superadmin.cookie)
        .send({ code: "PLAN_031_SUPER", name: "Plan Super", ...planPayload })
        .expect(201);
      const planOps = await request(server())
        .post("/v1/admin/plans")
        .set("Cookie", operations.cookie)
        .send({ code: "PLAN_031_OPS", name: "Plan Ops", ...planPayload })
        .expect(201);

      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/subscriptions")
          .set("Cookie", denied.cookie)
          .send({
            restaurantId: restSuper.restaurantId,
            planId: String(record(planSuper.body)["id"]),
            status: "ACTIVE",
          })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/subscriptions")
        .set("Cookie", superadmin.cookie)
        .send({
          restaurantId: restSuper.restaurantId,
          planId: String(record(planSuper.body)["id"]),
          status: "ACTIVE",
        })
        .expect(201);
      await request(server())
        .post("/v1/admin/subscriptions")
        .set("Cookie", operations.cookie)
        .send({
          restaurantId: restOps.restaurantId,
          planId: String(record(planOps.body)["id"]),
          status: "ACTIVE",
        })
        .expect(201);

      for (const denied of [security, reviewer]) {
        const r = await request(server())
          .post("/v1/admin/subscriptions/advance")
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(r.body);
      }
      await request(server())
        .post("/v1/admin/subscriptions/advance")
        .set("Cookie", superadmin.cookie)
        .expect(201);
      await request(server())
        .post("/v1/admin/subscriptions/advance")
        .set("Cookie", operations.cookie)
        .expect(201);

      // Declaraciones acknowledge -> SUPERADMIN, OPERATIONS y REVIEWER OK; SECURITY -> 403
      const decl1 = await request(server())
        .post(`/v1/restaurants/${restSuper.restaurantId}/subscription/declarations`)
        .set("Cookie", ownerCookie)
        .send({ amountCop: 50000, method: "NEQUI", reference: "REF-031-1" })
        .expect(201);
      const decl2 = await request(server())
        .post(`/v1/restaurants/${restSuper.restaurantId}/subscription/declarations`)
        .set("Cookie", ownerCookie)
        .send({ amountCop: 50000, method: "NEQUI", reference: "REF-031-2" })
        .expect(201);
      const decl3 = await request(server())
        .post(`/v1/restaurants/${restOps.restaurantId}/subscription/declarations`)
        .set("Cookie", ownerCookie)
        .send({ amountCop: 50000, method: "NEQUI", reference: "REF-031-3" })
        .expect(201);

      const secAck = await request(server())
        .post(`/v1/admin/declarations/${String(record(decl1.body)["id"])}/acknowledge`)
        .set("Cookie", security.cookie)
        .send({ note: "Security bloqueado" })
        .expect(403);
      expectForbiddenRole(secAck.body);

      await request(server())
        .post(`/v1/admin/declarations/${String(record(decl1.body)["id"])}/acknowledge`)
        .set("Cookie", reviewer.cookie)
        .send({ note: "Revisado por reviewer" })
        .expect(201);
      await request(server())
        .post(`/v1/admin/declarations/${String(record(decl2.body)["id"])}/acknowledge`)
        .set("Cookie", operations.cookie)
        .send({ note: "Revisado por operations" })
        .expect(201);
      await request(server())
        .post(`/v1/admin/declarations/${String(record(decl3.body)["id"])}/acknowledge`)
        .set("Cookie", superadmin.cookie)
        .send({ note: "Revisado por superadmin" })
        .expect(201);

      // 7) Casos de verificación -> SOLO SUPERADMIN y REVIEWER; OPERATIONS y SECURITY -> 403
      const c1 = await submitVerificationCaseForCourier(
        "cour-031-a@example.invalid",
        "9000310001",
        "D031A1",
        docLegalId,
      );
      const c2 = await submitVerificationCaseForCourier(
        "cour-031-b@example.invalid",
        "9000310002",
        "D031B2",
        docLegalId,
      );

      for (const denied of [operations, security]) {
        const listRes = await request(server())
          .get("/v1/admin/verification-cases")
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(listRes.body);
        const decRes = await request(server())
          .post(`/v1/admin/verification-cases/${c1.caseId}/decision`)
          .set("Cookie", denied.cookie)
          .send({ outcome: "APPROVED", reasonCode: "DOCS_OK", comment: "Bloqueado" })
          .expect(403);
        expectForbiddenRole(decRes.body);
      }

      await request(server())
        .get("/v1/admin/verification-cases")
        .set("Cookie", reviewer.cookie)
        .expect(200);
      await request(server())
        .post(`/v1/admin/verification-cases/${c1.caseId}/decision`)
        .set("Cookie", reviewer.cookie)
        .send({ outcome: "APPROVED", reasonCode: "DOCS_OK", comment: "Aprobado por reviewer" })
        .expect(201);

      await request(server())
        .get("/v1/admin/verification-cases")
        .set("Cookie", superadmin.cookie)
        .expect(200);
      await request(server())
        .post(`/v1/admin/verification-cases/${c2.caseId}/decision`)
        .set("Cookie", superadmin.cookie)
        .send({ outcome: "APPROVED", reasonCode: "DOCS_OK", comment: "Aprobado por superadmin" })
        .expect(201);

      // 8) Stats + suspender/rehabilitar domiciliarios y restaurantes -> SUPERADMIN y OPERATIONS; SECURITY y REVIEWER -> 403
      for (const denied of [security, reviewer]) {
        const s = await request(server())
          .get("/v1/admin/stats")
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(s.body);
        for (const path of [
          `/v1/admin/couriers/${c1.courierId}/suspend`,
          `/v1/admin/couriers/${c1.courierId}/reinstate`,
          `/v1/admin/restaurants/${restSuper.restaurantId}/suspend`,
          `/v1/admin/restaurants/${restSuper.restaurantId}/reinstate`,
        ]) {
          const r = await request(server())
            .post(path)
            .set("Cookie", denied.cookie)
            .send({ reason: "Rol bloqueado" })
            .expect(403);
          expectForbiddenRole(r.body);
        }
      }
      await request(server()).get("/v1/admin/stats").set("Cookie", superadmin.cookie).expect(200);
      await request(server()).get("/v1/admin/stats").set("Cookie", operations.cookie).expect(200);

      await request(server())
        .post(`/v1/admin/couriers/${c1.courierId}/suspend`)
        .set("Cookie", operations.cookie)
        .send({ reason: "Suspensión operativa 031" })
        .expect(201);
      await request(server())
        .post(`/v1/admin/couriers/${c1.courierId}/reinstate`)
        .set("Cookie", superadmin.cookie)
        .send({ reason: "Rehabilitación superadmin 031" })
        .expect(201);
      await request(server())
        .post(`/v1/admin/restaurants/${restOps.restaurantId}/suspend`)
        .set("Cookie", operations.cookie)
        .send({ reason: "Suspensión restaurante 031" })
        .expect(201);
      await request(server())
        .post(`/v1/admin/restaurants/${restOps.restaurantId}/reinstate`)
        .set("Cookie", superadmin.cookie)
        .send({ reason: "Rehabilitación restaurante 031" })
        .expect(201);

      // 9) Habeas data (POST /v1/data-subject-requests/:id/process) -> SOLO SUPERADMIN y SECURITY; OPERATIONS y REVIEWER -> 403
      const dsr1 = await request(server())
        .post("/v1/data-subject-requests")
        .set("Cookie", ownerCookie)
        .send({ type: "ACCESS", note: "Solicitud 031-1" })
        .expect(201);
      const dsr1Id = String(record(dsr1.body)["id"]);
      const dsr2 = await request(server())
        .post("/v1/data-subject-requests")
        .set("Cookie", ownerCookie)
        .send({ type: "ACCESS", note: "Solicitud 031-2" })
        .expect(201);
      const dsr2Id = String(record(dsr2.body)["id"]);

      for (const denied of [operations, reviewer]) {
        const listDenied = await request(server())
          .get("/v1/admin/data-subject-requests")
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(listDenied.body);

        const r = await request(server())
          .post(`/v1/data-subject-requests/${dsr1Id}/process`)
          .set("Cookie", denied.cookie)
          .send({ action: "COMPLETE" })
          .expect(403);
        expectForbiddenRole(r.body);
      }
      const secList = await request(server())
        .get("/v1/admin/data-subject-requests")
        .set("Cookie", security.cookie)
        .expect(200);
      expect((secList.body as unknown[]).map((row) => String(record(row)["id"]))).toContain(dsr1Id);
      await request(server())
        .get("/v1/admin/data-subject-requests")
        .set("Cookie", superadmin.cookie)
        .expect(200);
      await request(server())
        .post(`/v1/data-subject-requests/${dsr1Id}/process`)
        .set("Cookie", security.cookie)
        .send({ action: "COMPLETE" })
        .expect(201);
      await request(server())
        .post(`/v1/data-subject-requests/${dsr2Id}/process`)
        .set("Cookie", superadmin.cookie)
        .send({ action: "COMPLETE" })
        .expect(201);

      // 10) Incidentes (sin orderId, con orderId, ver, comentar, cambiar estado) -> SUPERADMIN y OPERATIONS; SECURITY y REVIEWER -> 403
      for (const denied of [security, reviewer]) {
        const noOrder = await request(server())
          .post("/v1/incidents")
          .set("Cookie", denied.cookie)
          .send({ type: "OTHER", severity: "LOW", summary: "Sin orderId bloqueado" })
          .expect(403);
        expectForbiddenRole(noOrder.body);
      }
      const incNoOrderOps = await request(server())
        .post("/v1/incidents")
        .set("Cookie", operations.cookie)
        .send({ type: "OTHER", severity: "MEDIUM", summary: "Incidente operativo sin orderId" })
        .expect(201);
      const incNoOrderId = String(record(incNoOrderOps.body)["id"]);

      await request(server())
        .post("/v1/incidents")
        .set("Cookie", superadmin.cookie)
        .send({ type: "OTHER", severity: "LOW", summary: "Incidente superadmin sin orderId" })
        .expect(201);

      // Pedido para probar incidentes con orderId + cancel + fail
      const order1Res = await request(server())
        .post("/v1/orders")
        .set("Cookie", ownerCookie)
        .send({
          branchId: restSuper.branchId,
          foodAmountCop: 30000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const order1Id = String(record(order1Res.body)["id"]);

      const order2Res = await request(server())
        .post("/v1/orders")
        .set("Cookie", ownerCookie)
        .send({
          branchId: restSuper.branchId,
          foodAmountCop: 32000,
          deliveryFeeCop: 6000,
          paymentMethod: "CASH",
        })
        .expect(201);
      const order2Id = String(record(order2Res.body)["id"]);

      for (const denied of [security, reviewer]) {
        const withOrder = await request(server())
          .post("/v1/incidents")
          .set("Cookie", denied.cookie)
          .send({
            orderId: order1Id,
            type: "OTHER",
            severity: "MEDIUM",
            summary: "Con orderId bloqueado",
          })
          .expect(403);
        expectForbiddenRole(withOrder.body);

        const viewDenied = await request(server())
          .get(`/v1/incidents/${incNoOrderId}`)
          .set("Cookie", denied.cookie)
          .expect(403);
        expectForbiddenRole(viewDenied.body);

        const commentDenied = await request(server())
          .post(`/v1/incidents/${incNoOrderId}/comments`)
          .set("Cookie", denied.cookie)
          .send({ comment: "Comentario bloqueado" })
          .expect(403);
        expectForbiddenRole(commentDenied.body);

        const statusDenied = await request(server())
          .post(`/v1/incidents/${incNoOrderId}/status`)
          .set("Cookie", denied.cookie)
          .send({ status: "INVESTIGATING", reason: "Estado bloqueado" })
          .expect(403);
        expectForbiddenRole(statusDenied.body);
      }

      const criticalInc = await request(server())
        .post("/v1/incidents")
        .set("Cookie", operations.cookie)
        .send({
          orderId: order2Id,
          type: "ACCIDENT",
          severity: "CRITICAL",
          summary: "Incidente crítico para probar fail",
        })
        .expect(201);
      expect(record(criticalInc.body)["status"]).toBe("OPEN");

      await request(server())
        .get(`/v1/incidents/${incNoOrderId}`)
        .set("Cookie", superadmin.cookie)
        .expect(200);
      await request(server())
        .post(`/v1/incidents/${incNoOrderId}/comments`)
        .set("Cookie", superadmin.cookie)
        .send({ comment: "Seguimiento superadmin" })
        .expect(201);
      await request(server())
        .post(`/v1/incidents/${incNoOrderId}/status`)
        .set("Cookie", operations.cookie)
        .send({ status: "INVESTIGATING", reason: "En revisión operativa" })
        .expect(201);

      // 11) Cancelar y fallar pedidos -> SUPERADMIN y OPERATIONS; SECURITY y REVIEWER -> 403
      for (const denied of [security, reviewer]) {
        const c = await request(server())
          .post(`/v1/orders/${order1Id}/cancel`)
          .set("Cookie", denied.cookie)
          .send({ reason: "Cancelación bloqueada" })
          .expect(403);
        expectForbiddenRole(c.body);

        const f = await request(server())
          .post(`/v1/orders/${order2Id}/fail`)
          .set("Cookie", denied.cookie)
          .send({ reason: "Fallo bloqueado" })
          .expect(403);
        expectForbiddenRole(f.body);
      }

      // Pasar order1 a SEEKING_COURIER para que CANCELLED_ADMIN sea una transición válida
      await pool.query(
        `UPDATE orders SET status = 'SEEKING_COURIER'::"OrderStatus" WHERE id = $1`,
        [order1Id],
      );
      const cancelledByOps = await request(server())
        .post(`/v1/orders/${order1Id}/cancel`)
        .set("Cookie", operations.cookie)
        .send({ reason: "Cancelación operativa 031" })
        .expect(201);
      expect(record(cancelledByOps.body)["status"]).toBe("CANCELLED_ADMIN");

      // Pasar order2 a PICKED_UP para que /fail sea una transición válida
      await pool.query(
        `UPDATE orders SET status = 'PICKED_UP'::"OrderStatus", "assignedCourierId" = $2 WHERE id = $1`,
        [order2Id, c2.courierId],
      );
      const failedBySuper = await request(server())
        .post(`/v1/orders/${order2Id}/fail`)
        .set("Cookie", superadmin.cookie)
        .send({ reason: "Fallo crítico verificado 031" })
        .expect(201);
      expect(record(failedBySuper.body)["status"]).toBe("FAILED");

      // 12) Invitaciones de domiciliario (POST /v1/courier-invitations) -> SUPERADMIN y OPERATIONS; SECURITY y REVIEWER -> 403
      for (const denied of [security, reviewer]) {
        const invPlatform = await request(server())
          .post("/v1/courier-invitations")
          .set("Cookie", denied.cookie)
          .send({})
          .expect(403);
        expectForbiddenRole(invPlatform.body);

        const invRest = await request(server())
          .post("/v1/courier-invitations")
          .set("Cookie", denied.cookie)
          .send({ restaurantId: restSuper.restaurantId })
          .expect(403);
        expectForbiddenRole(invRest.body);
      }
      await request(server())
        .post("/v1/courier-invitations")
        .set("Cookie", operations.cookie)
        .send({})
        .expect(201);
      await request(server())
        .post("/v1/courier-invitations")
        .set("Cookie", superadmin.cookie)
        .send({ restaurantId: restSuper.restaurantId })
        .expect(201);
    } finally {
      await pool.end();
    }
  });
});

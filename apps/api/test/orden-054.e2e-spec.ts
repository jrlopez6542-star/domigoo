import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-054";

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

async function registerUser(email: string): Promise<string> {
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
  return String(record(res.body)["token"]);
}

async function createRestaurant(params: {
  token: string;
  legalName: string;
  tradeName: string;
  nit: string;
  email: string;
  phoneE164: string;
  branchName: string;
  addressLine: string;
}): Promise<{ id: string; branchId: string }> {
  const res = await request(server())
    .post("/v1/restaurants")
    .set("Authorization", `Bearer ${params.token}`)
    .send({
      legalName: params.legalName,
      tradeName: params.tradeName,
      nit: params.nit,
      email: params.email,
      phoneE164: params.phoneE164,
      establishmentName: params.tradeName,
      branchName: params.branchName,
      addressLine: params.addressLine,
      longitude: -73.9132,
      latitude: 4.9655,
    })
    .expect(201);
  const body = record(res.body);
  return {
    id: String(body["id"]),
    branchId: String(body["branchId"]),
  };
}

describe("ORDEN 054 — Bandeja admin de restaurantes en revisión, devolución con motivo y activación", () => {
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

  it("valida roles, paginación por cursor, ausencia de PII/coordenadas, devolución transaccional, reviewNote privado y activación", async () => {
    const superToken = await registerUser("super-054@example.invalid");
    const opsToken = await registerUser("ops-054@example.invalid");
    const reviewerToken = await registerUser("rev-054@example.invalid");
    const securityToken = await registerUser("sec-054@example.invalid");
    const owner1Token = await registerUser("dueno-uno-054@example.invalid");
    const owner2Token = await registerUser("dueno-dos-054@example.invalid");
    const outsiderToken = await registerUser("ajeno-054@example.invalid");

    const db = new Pool({ connectionString: databaseUrl });
    try {
      // Verificar columna aditiva nullable VARCHAR(300)
      const colInfo = await db.query<{
        is_nullable: string;
        data_type: string;
        character_maximum_length: number | null;
      }>(
        `SELECT is_nullable, data_type, character_maximum_length
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'restaurants' AND column_name = 'reviewNote'`,
      );
      expect(colInfo.rows[0]).toEqual({
        is_nullable: "YES",
        data_type: "character varying",
        character_maximum_length: 300,
      });

      const roleRows: Array<[string, string, string]> = [
        ["super-054@example.invalid", "Super 054", "SUPERADMIN"],
        ["ops-054@example.invalid", "Operaciones 054", "OPERATIONS"],
        ["rev-054@example.invalid", "Revisor 054", "REVIEWER"],
        ["sec-054@example.invalid", "Seguridad 054", "SECURITY"],
      ];
      for (const [email, displayName, role] of roleRows) {
        await db.query(
          `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
           SELECT id, $2, $3::"PlatformRole", now(), now()
           FROM users WHERE email = $1`,
          [email, displayName, role],
        );
      }

      // Crear 3 restaurantes en PENDING_REVIEW (uno completo, uno sin ubicación ni horarios), 1 DRAFT y 1 ACTIVE
      const r1 = await createRestaurant({
        token: owner1Token,
        legalName: "Sabores del Valle S.A.S.",
        tradeName: "Sabores del Valle",
        nit: "900541001",
        email: "sabores-valle@example.invalid",
        phoneE164: "+573001115401",
        branchName: "Sede Centro",
        addressLine: "Carrera 4 # 3-20, Sopó",
      });
      await db.query(
        `INSERT INTO branch_hours (id, "branchId", weekday, "opensMinute", "closesMinute", closed)
         VALUES (gen_random_uuid(), $1, 1, 480, 1200, false)`,
        [r1.branchId],
      );
      await request(server())
        .post(`/v1/restaurants/${r1.id}/submit`)
        .set("Authorization", `Bearer ${owner1Token}`)
        .expect(201);

      const r2 = await createRestaurant({
        token: owner2Token,
        legalName: "Panadería El Trigo Ltda.",
        tradeName: "Panadería El Trigo",
        nit: "900541002",
        email: "panaderia-trigo@example.invalid",
        phoneE164: "+573001115402",
        branchName: "Sucursal Sur",
        addressLine: "Calle 7 # 1-15, Sopó",
      });
      // Simular sucursal sin ubicación ni horarios
      await db.query(`UPDATE branches SET location = NULL WHERE id = $1`, [r2.branchId]);
      await request(server())
        .post(`/v1/restaurants/${r2.id}/submit`)
        .set("Authorization", `Bearer ${owner2Token}`)
        .expect(201);

      const r3 = await createRestaurant({
        token: owner2Token,
        legalName: "Café Altura S.A.S.",
        tradeName: "Café Altura",
        nit: "900541003",
        email: "cafe-altura@example.invalid",
        phoneE164: "+573001115403",
        branchName: "Principal",
        addressLine: "Calle 10 # 4-50, Sopó",
      });
      await request(server())
        .post(`/v1/restaurants/${r3.id}/submit`)
        .set("Authorization", `Bearer ${owner2Token}`)
        .expect(201);

      const rDraft = await createRestaurant({
        token: owner2Token,
        legalName: "Borrador Cocina S.A.S.",
        tradeName: "Borrador Cocina",
        nit: "900541004",
        email: "borrador-cocina@example.invalid",
        phoneE164: "+573001115404",
        branchName: "Sede Borrador",
        addressLine: "Calle 11 # 2-10, Sopó",
      });

      // Fijar createdAt explícitos para probar orden más antiguos primero: r1 < r2 < r3
      await db.query(`UPDATE restaurants SET "createdAt" = '2026-12-01T10:00:00Z' WHERE id = $1`, [
        r1.id,
      ]);
      await db.query(`UPDATE restaurants SET "createdAt" = '2026-12-01T11:00:00Z' WHERE id = $1`, [
        r2.id,
      ]);
      await db.query(`UPDATE restaurants SET "createdAt" = '2026-12-01T12:00:00Z' WHERE id = $1`, [
        r3.id,
      ]);

      // 1. Control de acceso (401, 404 no-admin, 403 REVIEWER/SECURITY, 200 SUPERADMIN/OPERATIONS)
      await request(server()).get("/v1/admin/restaurants").expect(401);
      await request(server())
        .get("/v1/admin/restaurants")
        .set("Authorization", `Bearer ${outsiderToken}`)
        .expect(404);
      const revList = await request(server())
        .get("/v1/admin/restaurants")
        .set("Authorization", `Bearer ${reviewerToken}`)
        .expect(403);
      expect(record(revList.body)["code"]).toBe("ADMIN_ROLE_FORBIDDEN");
      const secList = await request(server())
        .get("/v1/admin/restaurants")
        .set("Authorization", `Bearer ${securityToken}`)
        .expect(403);
      expect(record(secList.body)["code"]).toBe("ADMIN_ROLE_FORBIDDEN");

      await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .send({ reason: "Motivo de prueba" })
        .expect(401);
      await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .set("Authorization", `Bearer ${reviewerToken}`)
        .send({ reason: "Motivo de prueba" })
        .expect(403);
      await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .set("Authorization", `Bearer ${securityToken}`)
        .send({ reason: "Motivo de prueba" })
        .expect(403);

      // Validaciones de query params
      await request(server())
        .get("/v1/admin/restaurants?status=CLOSED")
        .set("Authorization", `Bearer ${opsToken}`)
        .expect(400);
      await request(server())
        .get("/v1/admin/restaurants?limit=51")
        .set("Authorization", `Bearer ${opsToken}`)
        .expect(400);
      await request(server())
        .get("/v1/admin/restaurants?cursor=cursor-invalido")
        .set("Authorization", `Bearer ${opsToken}`)
        .expect(400);

      // 2. Paginación por cursor y orden más antiguos primero (OPERATIONS)
      const page1 = await request(server())
        .get("/v1/admin/restaurants?limit=2")
        .set("Authorization", `Bearer ${opsToken}`)
        .expect(200);
      const p1Body = record(page1.body);
      const p1Items = p1Body["restaurants"] as Array<Record<string, unknown>>;
      expect(p1Items.map((item) => item["id"])).toEqual([r1.id, r2.id]);
      expect(typeof p1Body["nextCursor"]).toBe("string");

      // Verificar branches con hasLocation / hasHours y cero fuga de hashes, coordenadas o PII de miembros
      const p1Serialized = JSON.stringify(p1Body);
      expect(p1Serialized).not.toContain("passwordHash");
      expect(p1Serialized).not.toContain("argon2");
      expect(p1Serialized).not.toContain("longitude");
      expect(p1Serialized).not.toContain("latitude");
      expect(p1Serialized).not.toContain("-73.9132");
      expect(p1Serialized).not.toContain("dueno-uno-054@example.invalid");
      expect(p1Serialized).not.toContain("dueno-dos-054@example.invalid");

      expect(p1Items[0]?.["branches"]).toEqual([
        expect.objectContaining({
          id: r1.branchId,
          name: "Sede Centro",
          addressLine: "Carrera 4 # 3-20, Sopó",
          hasLocation: true,
          hasHours: true,
        }),
      ]);
      expect(p1Items[1]?.["branches"]).toEqual([
        expect.objectContaining({
          id: r2.branchId,
          name: "Sucursal Sur",
          addressLine: "Calle 7 # 1-15, Sopó",
          hasLocation: false,
          hasHours: false,
        }),
      ]);

      const page2 = await request(server())
        .get(
          `/v1/admin/restaurants?limit=2&cursor=${encodeURIComponent(String(p1Body["nextCursor"]))}`,
        )
        .set("Authorization", `Bearer ${superToken}`)
        .expect(200);
      const p2Body = record(page2.body);
      const p2Items = p2Body["restaurants"] as Array<Record<string, unknown>>;
      expect(p2Items.map((item) => item["id"])).toEqual([r3.id]);
      expect(p2Body["nextCursor"]).toBeNull();

      // Filtro DRAFT
      const draftList = await request(server())
        .get("/v1/admin/restaurants?status=DRAFT")
        .set("Authorization", `Bearer ${opsToken}`)
        .expect(200);
      expect(
        (record(draftList.body)["restaurants"] as Array<Record<string, unknown>>).map(
          (item) => item["id"],
        ),
      ).toEqual([rDraft.id]);

      // 3. Validación de motivo al devolver y rechazo si no está en PENDING_REVIEW
      await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .set("Authorization", `Bearer ${opsToken}`)
        .send({ reason: "1234" })
        .expect(400);
      await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .set("Authorization", `Bearer ${opsToken}`)
        .send({ reason: "a".repeat(301) })
        .expect(400);
      await request(server())
        .post(`/v1/admin/restaurants/${rDraft.id}/return`)
        .set("Authorization", `Bearer ${opsToken}`)
        .send({ reason: "Este restaurante ya estaba en borrador" })
        .expect(404);
      await request(server())
        .post(`/v1/admin/restaurants/00000000-0000-0000-0000-000000000000/return`)
        .set("Authorization", `Bearer ${opsToken}`)
        .send({ reason: "No existe este registro" })
        .expect(404);

      // 4. Devolver r1 con motivo -> PENDING_REVIEW -> DRAFT + reviewNote + audit_logs
      const returnReason = "Verifica el NIT y el teléfono de contacto";
      const retRes = await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/return`)
        .set("Authorization", `Bearer ${opsToken}`)
        .send({ reason: `  ${returnReason}  ` })
        .expect(201);
      expect(retRes.body).toEqual({ status: "DRAFT", reviewNote: returnReason });

      const auditReturned = await db.query<{
        actorId: string | null;
        action: string;
        entityId: string;
        reason: string | null;
        diff: { status?: { from?: string; to?: string } };
      }>(
        `SELECT "actorId", action, "entityId", reason, diff
         FROM audit_logs
         WHERE action = 'restaurant.returned_to_draft' AND "entityId" = $1`,
        [r1.id],
      );
      expect(auditReturned.rows).toHaveLength(1);
      expect(auditReturned.rows[0]?.actorId).toBeTruthy();
      expect(auditReturned.rows[0]?.reason).toBe(returnReason);
      expect(auditReturned.rows[0]?.diff).toMatchObject({
        status: { from: "PENDING_REVIEW", to: "DRAFT" },
      });

      // 5. GET /v1/branches/mine expone reviewNote SOLO al miembro activo de ese restaurante
      const owner1Branches = await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${owner1Token}`)
        .expect(200);
      expect(record(owner1Branches.body)["branches"]).toEqual([
        expect.objectContaining({
          restaurantId: r1.id,
          restaurantStatus: "DRAFT",
          reviewNote: returnReason,
        }),
      ]);

      // Miembro de otros restaurantes no recibe ni ve el reviewNote de r1
      const owner2Branches = await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${owner2Token}`)
        .expect(200);
      const owner2Serialized = JSON.stringify(owner2Branches.body);
      expect(owner2Serialized).not.toContain(returnReason);
      expect(owner2Serialized).not.toContain(r1.id);

      // Usuario ajeno recibe 403
      await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${outsiderToken}`)
        .expect(403);

      // 6. Reenvío a revisión y activación limpia reviewNote = NULL + auditoría
      await request(server())
        .post(`/v1/restaurants/${r1.id}/submit`)
        .set("Authorization", `Bearer ${owner1Token}`)
        .expect(201);

      const activateRes = await request(server())
        .post(`/v1/admin/restaurants/${r1.id}/activate`)
        .set("Authorization", `Bearer ${superToken}`)
        .expect(201);
      expect(activateRes.body).toEqual({ status: "ACTIVE" });

      const activeRow = await db.query<{ status: string; reviewNote: string | null }>(
        `SELECT status::text AS status, "reviewNote" FROM restaurants WHERE id = $1`,
        [r1.id],
      );
      expect(activeRow.rows[0]).toEqual({ status: "ACTIVE", reviewNote: null });

      const owner1AfterActivate = await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${owner1Token}`)
        .expect(200);
      expect(record(owner1AfterActivate.body)["branches"]).toEqual([
        expect.objectContaining({
          restaurantId: r1.id,
          restaurantStatus: "ACTIVE",
          reviewNote: null,
        }),
      ]);

      const activeList = await request(server())
        .get("/v1/admin/restaurants?status=ACTIVE")
        .set("Authorization", `Bearer ${superToken}`)
        .expect(200);
      expect(
        (record(activeList.body)["restaurants"] as Array<Record<string, unknown>>).map(
          (item) => item["id"],
        ),
      ).toEqual([r1.id]);

      const auditActivated = await db.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE action = 'restaurant.activated' AND "entityId" = $1`,
        [r1.id],
      );
      expect(auditActivated.rows).toHaveLength(1);
    } finally {
      await db.end();
    }
  });

  it("ORDEN 054b: pagina con limit=1 sobre createdAt con microsegundos reales sin repetir elementos ni entrar en bucle", async () => {
    const opsToken = await registerUser("ops-054b@example.invalid");
    const ownerToken = await registerUser("dueno-054b@example.invalid");

    const db = new Pool({ connectionString: databaseUrl });
    try {
      await db.query(
        `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
         SELECT id, 'Operaciones 054b', 'OPERATIONS'::"PlatformRole", now(), now()
         FROM users WHERE email = 'ops-054b@example.invalid'`,
      );

      // Crear 3 restaurantes en PENDING_REVIEW sin fijar createdAt (conservando microsegundos reales de now())
      const createdIds: string[] = [];
      for (const idx of [1, 2, 3]) {
        const created = await createRestaurant({
          token: ownerToken,
          legalName: `Comidas Micro ${String(idx)} S.A.S.`,
          tradeName: `Comidas Micro ${String(idx)}`,
          nit: `90054900${String(idx)}`,
          email: `micro-${String(idx)}@example.invalid`,
          phoneE164: `+57300111940${String(idx)}`,
          branchName: `Sede ${String(idx)}`,
          addressLine: `Calle ${String(idx)} # 4-10, Sopó`,
        });
        await request(server())
          .post(`/v1/restaurants/${created.id}/submit`)
          .set("Authorization", `Bearer ${ownerToken}`)
          .expect(201);
        createdIds.push(created.id);
      }

      const expectedOrder = await db.query<{ id: string }>(
        `SELECT id
         FROM restaurants
         WHERE status = 'PENDING_REVIEW'
         ORDER BY date_trunc('milliseconds', "createdAt") ASC, id ASC`,
      );
      expect(expectedOrder.rows.map((row) => row.id)).toHaveLength(3);
      expect(new Set(expectedOrder.rows.map((row) => row.id))).toEqual(new Set(createdIds));

      // Recorrer con limit=1 y tope de iteraciones para fallar si hubiera bucle infinito
      const maxPages = 10;
      const seenIds: string[] = [];
      let cursor: string | null = null;
      let pages = 0;

      for (let i = 0; i < maxPages; i += 1) {
        const query =
          cursor === null
            ? "/v1/admin/restaurants?status=PENDING_REVIEW&limit=1"
            : `/v1/admin/restaurants?status=PENDING_REVIEW&limit=1&cursor=${encodeURIComponent(cursor)}`;
        const res = await request(server())
          .get(query)
          .set("Authorization", `Bearer ${opsToken}`)
          .expect(200);
        const body = record(res.body);
        const items = body["restaurants"] as Array<Record<string, unknown>>;
        pages += 1;
        for (const item of items) {
          seenIds.push(String(item["id"]));
        }
        cursor = typeof body["nextCursor"] === "string" ? body["nextCursor"] : null;
        if (cursor === null) {
          break;
        }
      }

      expect(cursor).toBeNull();
      expect(pages).toBe(3);
      expect(seenIds).toHaveLength(3);
      expect(new Set(seenIds).size).toBe(3);
      expect(seenIds).toEqual(expectedOrder.rows.map((row) => row.id));
    } finally {
      await db.end();
    }
  });
});

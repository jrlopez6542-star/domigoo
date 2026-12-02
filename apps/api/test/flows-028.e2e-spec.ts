import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { INVALID_PUBLIC_PHONE_MESSAGE } from "../src/restaurants/public-phone.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";
import { testEnv } from "./test-env.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-028";

type HttpServer = Parameters<typeof request>[0];
let currentApp: INestApplication | undefined;

function server(): HttpServer {
  if (currentApp === undefined) {
    throw new Error("La aplicación no arrancó");
  }
  return currentApp.getHttpServer() as HttpServer;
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

async function registerUser(email: string): Promise<{ userId: string; cookie: string }> {
  const res = await request(server())
    .post("/v1/auth/register")
    .send({
      email,
      password,
      client: "WEB",
      role: "RESTAURANT",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  const body = record(res.body);
  return {
    userId: String(body["id"]),
    cookie: sessionCookie(res.headers),
  };
}

async function seedRestaurantBranch(
  pool: Pool,
  input: {
    nit: string;
    legalName: string;
    tradeName: string;
    email: string;
    privateRestaurantPhone: string;
    restaurantStatus: "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "SUSPENDED" | "CLOSED";
    establishmentStatus?: "DRAFT" | "ACTIVE" | "PAUSED" | "CLOSED";
    branchName: string;
    branchStatus: "DRAFT" | "ACTIVE" | "PAUSED" | "CLOSED";
    privateBranchPhone?: string | null;
    publicPhone: string | null;
    neighborhood: string | null;
    addressLine?: string;
    ownerUserId?: string;
    /**
     * ORDEN 042 (L4-B): por defecto la sucursal sembrada con publicPhone trae su autorización
     * activa (como si el dueño hubiera marcado la casilla). `false` simula un número heredado,
     * guardado antes de la ORDEN 042, sin autorización.
     */
    publicationAuthorized?: boolean;
  },
): Promise<{ restaurantId: string; establishmentId: string; branchId: string }> {
  const rest = await pool.query<{ id: string }>(
    `INSERT INTO restaurants (
       id, "legalName", "tradeName", nit, email, "phoneE164", status, "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, $2, $3, $4, $5, $6::"RestaurantStatus", now(), now()
     ) RETURNING id`,
    [
      input.legalName,
      input.tradeName,
      input.nit,
      input.email,
      input.privateRestaurantPhone,
      input.restaurantStatus,
    ],
  );
  const restaurantId = rest.rows[0]?.id;
  if (restaurantId === undefined) {
    throw new Error("No se pudo insertar restaurante de prueba");
  }

  const est = await pool.query<{ id: string }>(
    `INSERT INTO establishments (
       id, "restaurantId", name, status, "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, $2, $3::"EstablishmentStatus", now(), now()
     ) RETURNING id`,
    [restaurantId, `Sede ${input.tradeName}`, input.establishmentStatus ?? "DRAFT"],
  );
  const establishmentId = est.rows[0]?.id;
  if (establishmentId === undefined) {
    throw new Error("No se pudo insertar establecimiento de prueba");
  }

  const br = await pool.query<{ id: string }>(
    `INSERT INTO branches (
       id, "establishmentId", name, "phoneE164", "publicPhone", "addressLine", neighborhood,
       location, status, "createdAt", "updatedAt"
     ) VALUES (
       gen_random_uuid(), $1, $2, $3, $4, $5, $6,
       ST_SetSRID(ST_MakePoint(-73.9125, 4.9652), 4326)::geography,
       $7::"BranchStatus", now(), now()
     ) RETURNING id`,
    [
      establishmentId,
      input.branchName,
      input.privateBranchPhone ?? null,
      input.publicPhone,
      input.addressLine ?? "Calle 10 # 5-20, Tocancipá",
      input.neighborhood,
      input.branchStatus,
    ],
  );
  const branchId = br.rows[0]?.id;
  if (branchId === undefined) {
    throw new Error("No se pudo insertar sucursal de prueba");
  }

  if (input.publicPhone !== null && input.publicationAuthorized !== false) {
    const granter =
      input.ownerUserId ??
      (
        await pool.query<{ id: string }>(
          `INSERT INTO users (id, email, status, "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, 'ACTIVE', now(), now()) RETURNING id`,
          [`dueno-${input.nit}@example.invalid`],
        )
      ).rows[0]?.id;
    await pool.query(
      `INSERT INTO branch_public_phone_authorizations
         (id, "branchId", "phoneE164", "statementVersion", "grantedById", "grantedAt")
       VALUES (gen_random_uuid(), $1, $2, 'l4b-042-v1', $3, now())`,
      [branchId, input.publicPhone, granter],
    );
  }

  if (input.ownerUserId !== undefined) {
    await pool.query(
      `INSERT INTO restaurant_memberships (
         id, "restaurantId", "userId", role, status, "createdAt", "updatedAt"
       ) VALUES (
         gen_random_uuid(), $1, $2, 'OWNER', 'ACTIVE', now(), now()
       )`,
      [restaurantId, input.ownerUserId],
    );
  }

  return { restaurantId, establishmentId, branchId };
}

describe("ORDEN 028 — Directorio público de restaurantes y WhatsApp (PostGIS)", () => {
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

  it("1) matriz completa 5 estados de restaurante × 4 estados de sucursal: solo ACTIVE/ACTIVE con publicPhone es visible (sin filtrar establishments.status)", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const restaurantStatuses = [
        "DRAFT",
        "PENDING_REVIEW",
        "ACTIVE",
        "SUSPENDED",
        "CLOSED",
      ] as const;
      const branchStatuses = ["DRAFT", "ACTIVE", "PAUSED", "CLOSED"] as const;

      let seq = 1;
      for (const rStatus of restaurantStatuses) {
        for (const bStatus of branchStatuses) {
          const code = String(seq).padStart(2, "0");
          seq += 1;
          await seedRestaurantBranch(pool, {
            nit: `90028000${code}`,
            legalName: `Matriz ${rStatus} ${bStatus} SAS`,
            tradeName: `Comercio ${rStatus} ${bStatus}`,
            email: `matriz-${code}@example.invalid`,
            privateRestaurantPhone: `+5731100000${code}`,
            restaurantStatus: rStatus,
            // Incluso si el establecimiento está en DRAFT, ACTIVE/ACTIVE con publicPhone debe aparecer (regla ORDEN 017)
            establishmentStatus: "DRAFT",
            branchName: `Sucursal ${bStatus}`,
            branchStatus: bStatus,
            publicPhone: `+5730028000${code}`,
            neighborhood: `Barrio ${code}`,
          });
        }
      }

      // ORDEN 042 (L4-B): sucursal ACTIVE/ACTIVE con número heredado SIN autorización NO aparece
      // (el número se conserva en la base pero no se publica hasta que el dueño lo autorice).
      await seedRestaurantBranch(pool, {
        nit: "9002800098",
        legalName: "Numero Heredado SAS",
        tradeName: "Invisible Sin Autorizacion",
        email: "heredado-wa@example.invalid",
        privateRestaurantPhone: "+573119999998",
        restaurantStatus: "ACTIVE",
        establishmentStatus: "ACTIVE",
        branchName: "Principal",
        branchStatus: "ACTIVE",
        publicPhone: "+573002800098",
        publicationAuthorized: false,
        neighborhood: "Centro",
      });

      // Sucursal ACTIVE/ACTIVE sin publicPhone NO debe aparecer
      await seedRestaurantBranch(pool, {
        nit: "9002800099",
        legalName: "Sin Telefono Publico SAS",
        tradeName: "Invisible Sin WhatsApp",
        email: "sin-wa@example.invalid",
        privateRestaurantPhone: "+573119999999",
        restaurantStatus: "ACTIVE",
        establishmentStatus: "ACTIVE",
        branchName: "Principal",
        branchStatus: "ACTIVE",
        publicPhone: null,
        neighborhood: "Centro",
      });

      const res = await request(server()).get("/v1/public/restaurants?limit=50").expect(200);
      const body = record(res.body);
      const items = body["items"] as Array<Record<string, unknown>>;

      expect(body["total"]).toBe(1);
      expect(items).toEqual([
        {
          tradeName: "Comercio ACTIVE ACTIVE",
          branchName: "Sucursal ACTIVE",
          neighborhood: "Barrio 10",
          whatsapp: "+573002800010",
        },
      ]);
    } finally {
      await pool.end();
    }
  });

  it("2) lista blanca estricta: no filtra NIT, correo, razón social, phoneE164, ids, dirección, coordenadas, horarios ni estados; no existe detalle por id", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const seeded = await seedRestaurantBranch(pool, {
        nit: "9009876543",
        legalName: "Razon Social Privada Secreta SAS",
        tradeName: "Fogón de Tocancipá",
        email: "privado-directorio-028@example.invalid",
        privateRestaurantPhone: "+573118887766",
        privateBranchPhone: "+573127776655",
        restaurantStatus: "ACTIVE",
        establishmentStatus: "ACTIVE",
        branchName: "Sede Principal",
        branchStatus: "ACTIVE",
        publicPhone: "+573005550128",
        neighborhood: "Centro Histórico",
        addressLine: "Carrera Privada 99 # 88-77",
      });

      await pool.query(
        `INSERT INTO branch_hours (id, "branchId", weekday, "opensMinute", "closesMinute", closed)
         VALUES (gen_random_uuid(), $1, 1, 480, 1200, false)`,
        [seeded.branchId],
      );

      const res = await request(server()).get("/v1/public/restaurants").expect(200);
      const body = record(res.body);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items).toHaveLength(1);
      expect(Object.keys(items[0] ?? {}).sort()).toEqual([
        "branchName",
        "neighborhood",
        "tradeName",
        "whatsapp",
      ]);

      const serialized = JSON.stringify(res.body);
      for (const forbidden of [
        seeded.restaurantId,
        seeded.establishmentId,
        seeded.branchId,
        "9009876543",
        "Razon Social Privada Secreta SAS",
        "privado-directorio-028@example.invalid",
        "+573118887766",
        "+573127776655",
        "Carrera Privada 99 # 88-77",
        "-73.9125",
        "4.9652",
        "opensMinute",
        "ACTIVE",
      ]) {
        expect(serialized).not.toContain(forbidden);
      }

      // No existe endpoint de detalle por id
      await request(server()).get(`/v1/public/restaurants/${seeded.restaurantId}`).expect(404);
      await request(server()).get(`/v1/public/restaurants/${seeded.branchId}`).expect(404);
    } finally {
      await pool.end();
    }
  });

  it("3) PATCH public-phone: solo OWNER activo del restaurante, valida E.164, limpia con '' y null, audita sin PII del teléfono", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const ownerA = await registerUser("owner-a-028@example.invalid");
      const managerA = await registerUser("manager-a-028@example.invalid");
      const operatorA = await registerUser("operator-a-028@example.invalid");
      const invitedOwnerA = await registerUser("invited-a-028@example.invalid");
      const revokedOwnerA = await registerUser("revoked-a-028@example.invalid");
      const ownerB = await registerUser("owner-b-028@example.invalid");

      const restA = await seedRestaurantBranch(pool, {
        nit: "9002811111",
        legalName: "Restaurante A SAS",
        tradeName: "Arepas A",
        email: "rest-a-028@example.invalid",
        privateRestaurantPhone: "+573101111111",
        restaurantStatus: "ACTIVE",
        branchName: "Principal A",
        branchStatus: "ACTIVE",
        publicPhone: null,
        neighborhood: "Verganzo",
        ownerUserId: ownerA.userId,
      });

      const restB = await seedRestaurantBranch(pool, {
        nit: "9002822222",
        legalName: "Restaurante B SAS",
        tradeName: "Bandejas B",
        email: "rest-b-028@example.invalid",
        privateRestaurantPhone: "+573102222222",
        restaurantStatus: "ACTIVE",
        branchName: "Principal B",
        branchStatus: "ACTIVE",
        publicPhone: null,
        neighborhood: "La Fuente",
        ownerUserId: ownerB.userId,
      });

      await pool.query(
        `INSERT INTO restaurant_memberships (id, "restaurantId", "userId", role, status, "createdAt", "updatedAt")
         VALUES
           (gen_random_uuid(), $1, $2, 'MANAGER', 'ACTIVE', now(), now()),
           (gen_random_uuid(), $1, $3, 'OPERATOR', 'ACTIVE', now(), now()),
           (gen_random_uuid(), $1, $4, 'OWNER', 'INVITED', now(), now()),
           (gen_random_uuid(), $1, $5, 'OWNER', 'REVOKED', now(), now())`,
        [
          restA.restaurantId,
          managerA.userId,
          operatorA.userId,
          invitedOwnerA.userId,
          revokedOwnerA.userId,
        ],
      );

      const urlA = `/v1/restaurants/${restA.restaurantId}/branches/${restA.branchId}/public-phone`;

      // Sin sesión -> 401
      await request(server()).patch(urlA).send({ publicPhone: "+573004445566" }).expect(401);

      // Otros roles, membresías no activas y dueño de otro restaurante -> 404
      for (const cookie of [
        managerA.cookie,
        operatorA.cookie,
        invitedOwnerA.cookie,
        revokedOwnerA.cookie,
        ownerB.cookie,
      ]) {
        await request(server())
          .patch(urlA)
          .set("Cookie", cookie)
          .send({ publicPhone: "+573004445566", publicationConsent: true })
          .expect(404);
      }

      // Dueño de A con branch de B -> 404; ids no-UUID -> 404
      await request(server())
        .patch(`/v1/restaurants/${restA.restaurantId}/branches/${restB.branchId}/public-phone`)
        .set("Cookie", ownerA.cookie)
        .send({ publicPhone: "+573004445566", publicationConsent: true })
        .expect(404);
      await request(server())
        .patch(`/v1/restaurants/no-uuid/branches/no-uuid/public-phone`)
        .set("Cookie", ownerA.cookie)
        .send({ publicPhone: "+573004445566", publicationConsent: true })
        .expect(404);

      // Validación E.164 Colombia -> 422 en español sin ids internos
      for (const badBody of [
        { publicPhone: "3004445566" },
        { publicPhone: "+12025550123" },
        { publicPhone: "+57300444" },
        { publicPhone: "invalido" },
        {},
      ]) {
        const res422 = await request(server())
          .patch(urlA)
          .set("Cookie", ownerA.cookie)
          .send(badBody)
          .expect(422);
        expect(record(res422.body)).toEqual({ message: INVALID_PUBLIC_PHONE_MESSAGE });
      }

      // ORDEN 042 (L4-B): sin la casilla expresa (o con un valor distinto de true) -> 422 con
      // código, nada se guarda ni se publica.
      for (const consent of [undefined, false, "true"]) {
        const noConsent = await request(server())
          .patch(urlA)
          .set("Cookie", ownerA.cookie)
          .send({
            publicPhone: "+57 300 444 5566",
            ...(consent === undefined ? {} : { publicationConsent: consent }),
          })
          .expect(422);
        expect(record(noConsent.body)["code"]).toBe("PUBLIC_PHONE_CONSENT_REQUIRED");
      }
      const notSaved = await pool.query<{ publicPhone: string | null; grants: string }>(
        `SELECT b."publicPhone",
                (SELECT count(*) FROM branch_public_phone_authorizations a WHERE a."branchId" = b.id)::text AS grants
         FROM branches b WHERE b.id = $1`,
        [restA.branchId],
      );
      expect(notSaved.rows[0]).toEqual({ publicPhone: null, grants: "0" });

      // OWNER activo de A fija el número con espacios y la casilla -> se guarda normalizado, queda la
      // evidencia de la autorización y aparece en directorio y branches/mine
      const setRes = await request(server())
        .patch(urlA)
        .set("Cookie", ownerA.cookie)
        .set("User-Agent", "Navegador de prueba 042")
        .send({ publicPhone: "+57 300 444 5566", publicationConsent: true })
        .expect(200);
      expect(record(setRes.body)).toEqual({
        publicPhone: "+573004445566",
        publicationAuthorized: true,
      });
      const grant = await pool.query<{
        phoneE164: string;
        statementVersion: string;
        grantedById: string;
        revokedAt: Date | null;
        userAgent: string | null;
      }>(
        `SELECT "phoneE164", "statementVersion", "grantedById", "revokedAt", "userAgent"
         FROM branch_public_phone_authorizations WHERE "branchId" = $1`,
        [restA.branchId],
      );
      expect(grant.rows).toEqual([
        {
          phoneE164: "+573004445566",
          statementVersion: "l4b-042-v1",
          grantedById: ownerA.userId,
          revokedAt: null,
          userAgent: "Navegador de prueba 042",
        },
      ]);
      // La evidencia solo admite revocación: cambiar el número autorizado falla.
      await expect(
        pool.query(
          `UPDATE branch_public_phone_authorizations SET "phoneE164" = '+573000000000' WHERE "branchId" = $1`,
          [restA.branchId],
        ),
      ).rejects.toThrow(/solo se permite revocar/);

      const dirAfterSet = await request(server()).get("/v1/public/restaurants").expect(200);
      expect(record(dirAfterSet.body)["items"]).toEqual([
        {
          tradeName: "Arepas A",
          branchName: "Principal A",
          neighborhood: "Verganzo",
          whatsapp: "+573004445566",
        },
      ]);

      const mineRes = await request(server())
        .get("/v1/branches/mine")
        .set("Cookie", ownerA.cookie)
        .expect(200);
      expect(record(mineRes.body)["branches"]).toEqual([
        expect.objectContaining({
          id: restA.branchId,
          publicPhone: "+573004445566",
          publicPhoneAuthorized: true,
          membershipRole: "OWNER",
        }),
      ]);

      // MANAGER y OPERATOR reciben únicamente su propio membershipRole en GET /v1/branches/mine
      const managerMine = await request(server())
        .get("/v1/branches/mine")
        .set("Cookie", managerA.cookie)
        .expect(200);
      expect(record(managerMine.body)["branches"]).toEqual([
        expect.objectContaining({
          id: restA.branchId,
          publicPhone: "+573004445566",
          membershipRole: "MANAGER",
        }),
      ]);

      const operatorMine = await request(server())
        .get("/v1/branches/mine")
        .set("Cookie", operatorA.cookie)
        .expect(200);
      expect(record(operatorMine.body)["branches"]).toEqual([
        expect.objectContaining({
          id: restA.branchId,
          publicPhone: "+573004445566",
          membershipRole: "OPERATOR",
        }),
      ]);

      // Limpiar con "" lo saca del directorio
      const clearEmpty = await request(server())
        .patch(urlA)
        .set("Cookie", ownerA.cookie)
        .send({ publicPhone: "" })
        .expect(200);
      expect(record(clearEmpty.body)).toEqual({ publicPhone: null, publicationAuthorized: false });
      const revoked = await pool.query<{ active: string; revokedBy: string | null }>(
        `SELECT count(*) FILTER (WHERE "revokedAt" IS NULL)::text AS active,
                max("revokedById"::text) AS "revokedBy"
         FROM branch_public_phone_authorizations WHERE "branchId" = $1`,
        [restA.branchId],
      );
      expect(revoked.rows[0]).toEqual({ active: "0", revokedBy: ownerA.userId });

      const dirAfterEmpty = await request(server()).get("/v1/public/restaurants").expect(200);
      expect(record(dirAfterEmpty.body)["total"]).toBe(0);
      expect(record(dirAfterEmpty.body)["items"]).toEqual([]);

      // Fijar de nuevo y limpiar con null
      await request(server())
        .patch(urlA)
        .set("Cookie", ownerA.cookie)
        .send({ publicPhone: "+573009998877", publicationConsent: true })
        .expect(200);
      const clearNull = await request(server())
        .patch(urlA)
        .set("Cookie", ownerA.cookie)
        .send({ publicPhone: null })
        .expect(200);
      expect(record(clearNull.body)).toEqual({ publicPhone: null, publicationAuthorized: false });

      const dirAfterNull = await request(server()).get("/v1/public/restaurants").expect(200);
      expect(record(dirAfterNull.body)["total"]).toBe(0);

      // Auditoría registrada sin el número en claro en audit_logs
      const audits = await pool.query<{
        actorId: string;
        actorKind: string;
        action: string;
        entityType: string;
        entityId: string;
        diff: Record<string, unknown>;
      }>(
        `SELECT "actorId", "actorKind"::text AS "actorKind", action, "entityType", "entityId", diff
         FROM audit_logs
         WHERE action = 'branch.public_phone_updated'
         ORDER BY "createdAt" ASC`,
      );
      expect(audits.rows).toHaveLength(4);
      expect(audits.rows[0]).toEqual({
        actorId: ownerA.userId,
        actorKind: "RESTAURANT",
        action: "branch.public_phone_updated",
        entityType: "branch",
        entityId: restA.branchId,
        diff: {
          publicPhone: { from: null, to: "configured" },
          publicationAuthorization: "granted",
        },
      });
      expect(audits.rows[1]?.diff).toEqual({
        publicPhone: { from: "configured", to: null },
        publicationAuthorization: "revoked",
      });
      const serializedAudits = JSON.stringify(audits.rows);
      expect(serializedAudits).not.toContain("+573004445566");
      expect(serializedAudits).not.toContain("+573009998877");
    } finally {
      await pool.end();
    }
  });

  it("4) búsqueda q escapa % y _, orden estable por nombre y paginación con tope 50", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const seeds = [
        {
          nit: "9002830001",
          tradeName: "Zanahoria Feliz",
          branchName: "Norte",
          neighborhood: "La Esmeralda",
          publicPhone: "+573003000001",
        },
        {
          nit: "9002830002",
          tradeName: "Café 100% Puro",
          branchName: "Centro",
          neighborhood: "Parque",
          publicPhone: "+573003000002",
        },
        {
          nit: "9002830003",
          tradeName: "Asados El_Fogón",
          branchName: "Sur",
          neighborhood: "Tibitoc",
          publicPhone: "+573003000003",
        },
        {
          nit: "9002830004",
          tradeName: "Arepa Dorada",
          branchName: "Principal",
          neighborhood: "Centro",
          publicPhone: "+573003000004",
        },
      ];
      for (const item of seeds) {
        await seedRestaurantBranch(pool, {
          nit: item.nit,
          legalName: `${item.tradeName} SAS`,
          tradeName: item.tradeName,
          email: `search-${item.nit}@example.invalid`,
          privateRestaurantPhone: "+573109990000",
          restaurantStatus: "ACTIVE",
          branchName: item.branchName,
          branchStatus: "ACTIVE",
          publicPhone: item.publicPhone,
          neighborhood: item.neighborhood,
        });
      }

      // % no actúa como comodín: solo encuentra "Café 100% Puro"
      const percentRes = await request(server())
        .get("/v1/public/restaurants")
        .query({ q: "%" })
        .expect(200);
      expect(record(percentRes.body)["total"]).toBe(1);
      expect(record(percentRes.body)["items"]).toEqual([
        {
          tradeName: "Café 100% Puro",
          branchName: "Centro",
          neighborhood: "Parque",
          whatsapp: "+573003000002",
        },
      ]);

      // _ no actúa como comodín: solo encuentra "Asados El_Fogón"
      const underscoreRes = await request(server())
        .get("/v1/public/restaurants")
        .query({ q: "_" })
        .expect(200);
      expect(record(underscoreRes.body)["total"]).toBe(1);
      expect(record(underscoreRes.body)["items"]).toEqual([
        {
          tradeName: "Asados El_Fogón",
          branchName: "Sur",
          neighborhood: "Tibitoc",
          whatsapp: "+573003000003",
        },
      ]);

      // Búsqueda por barrio
      const neighborhoodRes = await request(server())
        .get("/v1/public/restaurants")
        .query({ q: "tibitoc" })
        .expect(200);
      expect(record(neighborhoodRes.body)["total"]).toBe(1);

      // Orden estable por nombre + paginación + tope máximo 50
      const page1 = await request(server())
        .get("/v1/public/restaurants?limit=2&offset=0")
        .expect(200);
      expect(record(page1.body)["total"]).toBe(4);
      expect(record(page1.body)["limit"]).toBe(2);
      expect(record(page1.body)["offset"]).toBe(0);
      expect(
        (record(page1.body)["items"] as Array<{ tradeName: string }>).map((i) => i.tradeName),
      ).toEqual(["Arepa Dorada", "Asados El_Fogón"]);

      const page2 = await request(server())
        .get("/v1/public/restaurants?limit=2&offset=2")
        .expect(200);
      expect(
        (record(page2.body)["items"] as Array<{ tradeName: string }>).map((i) => i.tradeName),
      ).toEqual(["Café 100% Puro", "Zanahoria Feliz"]);

      const capped = await request(server())
        .get("/v1/public/restaurants?limit=999&offset=10")
        .expect(200);
      expect(record(capped.body)["limit"]).toBe(50);
      expect(record(capped.body)["total"]).toBe(4);
      expect(record(capped.body)["items"]).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("5) rate limit en GET /v1/public/restaurants responde 429 con Retry-After incluso con barra final o mayúsculas", async () => {
    const previousMax = process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = "3";
    try {
      const clientIp = "198.51.100.28";
      for (let i = 0; i < 3; i += 1) {
        await request(server())
          .get("/v1/public/restaurants")
          .set("X-Forwarded-For", clientIp)
          .expect(200);
      }
      const blocked = await request(server())
        .get("/v1/public/restaurants")
        .set("X-Forwarded-For", clientIp)
        .expect(429);
      expect(blocked.headers["retry-after"]).toBeDefined();
      expect(record(blocked.body)["message"]).toBe("Demasiadas solicitudes. Intenta más tarde.");

      // ORDEN 029 ítem 7: barra final y mayúsculas no evaden el límite
      await request(server())
        .get("/v1/public/restaurants/")
        .set("X-Forwarded-For", clientIp)
        .expect(429);
      await request(server())
        .get("/V1/PUBLIC/RESTAURANTS")
        .set("X-Forwarded-For", clientIp)
        .expect(429);
    } finally {
      if (previousMax === undefined) {
        delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
      } else {
        process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = previousMax;
      }
    }
  });
});

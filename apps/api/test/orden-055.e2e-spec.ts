import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, readEnv, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { TEMPORARY_PASSWORD_LENGTH } from "../src/identity/password.js";
import { PASSWORD_CHANGE_REQUIRED_CODE } from "../src/identity/session.guard.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const initialPassword = "clave-inicial-055";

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
      password: initialPassword,
      client: "MOBILE",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  const body = record(res.body);
  expect(body["mustChangePassword"]).toBe(false);
  return {
    id: String(body["id"]),
    token: String(body["token"]),
  };
}

describe("ORDEN 055 — Restablecimiento por SUPERADMIN y cambio obligatorio de contraseña", () => {
  const env = readEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" });
  const originalResetMax = process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_MAX"];

  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    currentApp = await createApp(env);
  });

  afterEach(async () => {
    if (originalResetMax === undefined) {
      delete process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_MAX"];
    } else {
      process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_MAX"] = originalResetMax;
    }
    await currentApp?.close();
    currentApp = undefined;
  });

  it("cubre roles, no auto-reset, revocación de sesiones, guard 403 PASSWORD_CHANGE_REQUIRED, cambio de clave, throttling, auditoría sin secretos y rate limit", async () => {
    const superUser = await registerUser("super-055@example.invalid");
    const opsUser = await registerUser("ops-055@example.invalid");
    const targetUser = await registerUser("restaurante-055@example.invalid");
    const secondTarget = await registerUser("domiciliario-055@example.invalid");

    const db = new Pool({ connectionString: databaseUrl });
    try {
      // Verificar columna mustChangePassword NOT NULL DEFAULT false
      const colInfo = await db.query<{
        is_nullable: string;
        data_type: string;
        column_default: string | null;
      }>(
        `SELECT is_nullable, data_type, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'mustChangePassword'`,
      );
      expect(colInfo.rows[0]).toEqual({
        is_nullable: "NO",
        data_type: "boolean",
        column_default: "false",
      });

      await db.query(
        `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
         VALUES ($1, 'Super 055', 'SUPERADMIN'::"PlatformRole", now(), now()),
                ($2, 'Ops 055', 'OPERATIONS'::"PlatformRole", now(), now())`,
        [superUser.id, opsUser.id],
      );

      // 1. Control de acceso: anónimo 401, no-admin 404, OPERATIONS 403
      await request(server())
        .post("/v1/admin/users/reset-password")
        .send({ email: "restaurante-055@example.invalid", reason: "Solicitud verificada" })
        .expect(401);
      await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${targetUser.token}`)
        .send({ email: "domiciliario-055@example.invalid", reason: "Solicitud verificada" })
        .expect(404);
      const opsForbidden = await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${opsUser.token}`)
        .send({ email: "restaurante-055@example.invalid", reason: "Solicitud verificada" })
        .expect(403);
      expect(record(opsForbidden.body)["code"]).toBe("ADMIN_ROLE_FORBIDDEN");

      // Validaciones de cuerpo y no auto-reset (422)
      await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({
          email: "restaurante-055@example.invalid",
          phoneE164: "+573001112233",
          reason: "Ambos identificadores",
        })
        .expect(400);
      await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({ email: "noexiste-055@example.invalid", reason: "Usuario inexistente" })
        .expect(404);
      const selfReset = await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({ email: "super-055@example.invalid", reason: "Intento de auto-reset" })
        .expect(422);
      expect(record(selfReset.body)["message"]).toBe("Usa Cambiar contraseña");

      // Crear restaurante cuyo dueño es targetUser antes del restablecimiento (para cubrir RestaurantMemberGuard)
      const createRestaurantRes = await request(server())
        .post("/v1/restaurants")
        .set("Authorization", `Bearer ${targetUser.token}`)
        .send({
          legalName: "Razon Social 055",
          tradeName: "Restaurante 055",
          nit: "900000551",
          email: "contacto-055@example.invalid",
          phoneE164: "+573001110551",
          establishmentName: "Sede 055",
          branchName: "Principal",
          addressLine: "Calle 10 # 4-20",
          longitude: -73.9132,
          latitude: 4.9655,
        })
        .expect(201);
      const restaurantId = String(record(createRestaurantRes.body)["id"]);
      await request(server())
        .get(`/v1/restaurants/${restaurantId}`)
        .set("Authorization", `Bearer ${targetUser.token}`)
        .expect(200);

      // 2. SUPERADMIN restablece contraseña de targetUser
      const resetRes = await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({
          email: "restaurante-055@example.invalid",
          reason: "Verificado por llamada con el propietario",
        })
        .expect(200);
      expect(resetRes.headers["cache-control"]).toBe("no-store");
      const tempPassword = String(record(resetRes.body)["temporaryPassword"]);
      expect(tempPassword).toHaveLength(TEMPORARY_PASSWORD_LENGTH);
      expect(tempPassword).not.toMatch(/[0O1lI]/);

      // Sesión previa del usuario fue revocada
      await request(server())
        .get("/v1/auth/me")
        .set("Authorization", `Bearer ${targetUser.token}`)
        .expect(401);

      // Contraseña antigua ya no permite ingresar
      await request(server())
        .post("/v1/auth/login")
        .send({
          email: "restaurante-055@example.invalid",
          password: initialPassword,
          client: "MOBILE",
        })
        .expect(401);

      // Auditoría user.password_reset_by_admin registrada SIN contraseña
      const resetAudit = await db.query<{
        actorId: string;
        action: string;
        entityId: string;
        reason: string | null;
        diff: unknown;
      }>(
        `SELECT "actorId", action, "entityId", reason, diff
         FROM audit_logs
         WHERE action = 'user.password_reset_by_admin' AND "entityId" = $1`,
        [targetUser.id],
      );
      expect(resetAudit.rows).toHaveLength(1);
      expect(resetAudit.rows[0]?.actorId).toBe(superUser.id);
      expect(resetAudit.rows[0]?.reason).toBe("Verificado por llamada con el propietario");
      expect(JSON.stringify(resetAudit.rows)).not.toContain(tempPassword);

      // 3. Login con contraseña temporal -> mustChangePassword = true (dos sesiones para probar revocación de las demás)
      const login1 = await request(server())
        .post("/v1/auth/login")
        .send({
          email: "restaurante-055@example.invalid",
          password: tempPassword,
          client: "MOBILE",
        })
        .expect(200);
      expect(record(login1.body)["mustChangePassword"]).toBe(true);
      const session1Token = String(record(login1.body)["token"]);

      const login2 = await request(server())
        .post("/v1/auth/login")
        .send({
          email: "restaurante-055@example.invalid",
          password: tempPassword,
          client: "MOBILE",
        })
        .expect(200);
      const session2Token = String(record(login2.body)["token"]);

      // Mientras mustChangePassword = true: GET /v1/auth/me permitido, rutas protegidas (SessionGuard y RestaurantMemberGuard) devuelven 403 PASSWORD_CHANGE_REQUIRED
      const meForced = await request(server())
        .get("/v1/auth/me")
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(200);
      expect(record(meForced.body)["mustChangePassword"]).toBe(true);

      const blockedProtected = await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(403);
      expect(record(blockedProtected.body)).toMatchObject({
        code: PASSWORD_CHANGE_REQUIRED_CODE,
        message: "Debes cambiar tu contraseña",
      });

      const blockedRestaurant = await request(server())
        .get(`/v1/restaurants/${restaurantId}`)
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(403);
      expect(record(blockedRestaurant.body)).toMatchObject({
        code: PASSWORD_CHANGE_REQUIRED_CODE,
        message: "Debes cambiar tu contraseña",
      });

      // Validaciones de change-password
      await request(server())
        .post("/v1/auth/change-password")
        .set("Authorization", `Bearer ${session1Token}`)
        .send({ currentPassword: tempPassword, newPassword: "corta" })
        .expect(400);
      await request(server())
        .post("/v1/auth/change-password")
        .set("Authorization", `Bearer ${session1Token}`)
        .send({ currentPassword: tempPassword, newPassword: tempPassword })
        .expect(422);
      await request(server())
        .post("/v1/auth/change-password")
        .set("Authorization", `Bearer ${session1Token}`)
        .send({ currentPassword: "incorrecta-055-xxxx", newPassword: "NuevaClaveSegura055!" })
        .expect(401);

      // 4. Cambio exitoso: conserva sesión 1, revoca sesión 2, limpia mustChangePassword, audita sin secretos
      const newPassword = "NuevaClaveSegura055!";
      const changeRes = await request(server())
        .post("/v1/auth/change-password")
        .set("Authorization", `Bearer ${session1Token}`)
        .send({ currentPassword: tempPassword, newPassword })
        .expect(200);
      expect(changeRes.headers["cache-control"]).toBe("no-store");
      expect(changeRes.body).toEqual({ ok: true, mustChangePassword: false });

      // Sesión 1 sigue válida y ya accede tanto a rutas SessionGuard como a RestaurantMemberGuard (200)
      const meAfter = await request(server())
        .get("/v1/auth/me")
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(200);
      expect(record(meAfter.body)["mustChangePassword"]).toBe(false);

      const branchesAfter = await request(server())
        .get("/v1/branches/mine")
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(200);
      expect(Array.isArray(record(branchesAfter.body)["branches"])).toBe(true);

      const restaurantAfter = await request(server())
        .get(`/v1/restaurants/${restaurantId}`)
        .set("Authorization", `Bearer ${session1Token}`)
        .expect(200);
      expect(record(restaurantAfter.body)).toMatchObject({
        id: restaurantId,
        tradeName: "Restaurante 055",
      });

      // Sesión 2 fue revocada
      await request(server())
        .get("/v1/auth/me")
        .set("Authorization", `Bearer ${session2Token}`)
        .expect(401);

      // Auditoría user.password_changed sin secretos
      const changeAudit = await db.query<{ actorId: string; action: string; diff: unknown }>(
        `SELECT "actorId", action, diff
         FROM audit_logs
         WHERE action = 'user.password_changed' AND "entityId" = $1`,
        [targetUser.id],
      );
      expect(changeAudit.rows).toHaveLength(1);
      expect(changeAudit.rows[0]?.actorId).toBe(targetUser.id);
      const serializedAudit = JSON.stringify(changeAudit.rows);
      expect(serializedAudit).not.toContain(tempPassword);
      expect(serializedAudit).not.toContain(newPassword);

      // 5. Throttling en change-password tras 5 intentos fallidos -> 429 con Retry-After
      for (let i = 0; i < 5; i += 1) {
        await request(server())
          .post("/v1/auth/change-password")
          .set("Authorization", `Bearer ${session1Token}`)
          .send({ currentPassword: "clave-equivocada-123", newPassword: "OtraClaveValida2026!" })
          .expect(401);
      }
      const throttledChange = await request(server())
        .post("/v1/auth/change-password")
        .set("Authorization", `Bearer ${session1Token}`)
        .send({ currentPassword: newPassword, newPassword: "OtraClaveValida2026!" })
        .expect(429);
      expect(Number(throttledChange.headers["retry-after"])).toBeGreaterThan(0);

      // 6. Rate limit propio de POST /v1/admin/users/reset-password (límite=1 en ventana limpia -> 1º ok, 2º 429)
      await db.query(`DELETE FROM rate_limit_buckets WHERE "key" LIKE 'rl:admin_pwd_reset:%'`);
      process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_MAX"] = "1";
      await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({
          email: "domiciliario-055@example.invalid",
          reason: "Segundo restablecimiento válido",
        })
        .expect(200);
      const limitedReset = await request(server())
        .post("/v1/admin/users/reset-password")
        .set("Authorization", `Bearer ${superUser.token}`)
        .send({
          email: "domiciliario-055@example.invalid",
          reason: "Tercer restablecimiento excede límite",
        })
        .expect(429);
      expect(Number(limitedReset.headers["retry-after"])).toBeGreaterThan(0);
      expect(secondTarget.id).toBeTruthy();
    } finally {
      await db.end();
    }
  }, 240_000);
});

import { Logger, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Response } from "express";
import type { AuditRecorder } from "../audit/audit.service.js";
import type { Database } from "../database.js";
import type { RateLimitService } from "../rate-limit/rate-limit.service.js";
import { RestaurantMemberGuard, type RestaurantRequest } from "../restaurants/restaurant.guard.js";
import type { RestaurantRepository } from "../restaurants/restaurant.repository.js";
import { AdminController } from "./admin.controller.js";
import { AdminGuard, PlatformRolesGuard, type AdminRequest } from "./admin.guard.js";
import type { IdentityRepository } from "./identity.repository.js";
import {
  AuthError,
  IdentityService,
  parseAdminResetPasswordInput,
  parseChangePasswordInput,
} from "./identity.service.js";
import {
  generateTemporaryPassword,
  hashPassword,
  TEMPORARY_PASSWORD_ALPHABET,
  TEMPORARY_PASSWORD_LENGTH,
} from "./password.js";
import {
  PASSWORD_CHANGE_REQUIRED_CODE,
  PASSWORD_CHANGE_REQUIRED_MESSAGE,
  SessionGuard,
  type AuthenticatedRequest,
} from "./session.guard.js";

describe("ORDEN 055 — Restablecimiento admin, cambio obligatorio y sin fuga de secretos (unit)", () => {
  it("generateTemporaryPassword genera 16 caracteres del alfabeto sin caracteres ambiguos (0/O/1/l/I)", () => {
    const generated = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      const pwd = generateTemporaryPassword();
      expect(pwd).toHaveLength(TEMPORARY_PASSWORD_LENGTH);
      expect(pwd).not.toMatch(/[0O1lI]/);
      for (const ch of pwd) {
        expect(TEMPORARY_PASSWORD_ALPHABET).toContain(ch);
      }
      generated.add(pwd);
    }
    expect(generated.size).toBe(100);
  });

  it("parseAdminResetPasswordInput exige exactamente correo o teléfono y motivo entre 5 y 200 caracteres", () => {
    expect(
      parseAdminResetPasswordInput({
        email: "Restaurante@Example.Invalid",
        reason: "  Solicitud verificada  ",
      }),
    ).toEqual({
      email: "restaurante@example.invalid",
      phoneE164: null,
      reason: "Solicitud verificada",
    });

    expect(
      parseAdminResetPasswordInput({
        phoneE164: "+573001112233",
        reason: "Verificado por llamada",
      }),
    ).toEqual({
      email: null,
      phoneE164: "+573001112233",
      reason: "Verificado por llamada",
    });

    // Ambos o ninguno -> 400
    expect(() =>
      parseAdminResetPasswordInput({
        email: "a@example.invalid",
        phoneE164: "+573001112233",
        reason: "Motivo válido",
      }),
    ).toThrow(AuthError);
    expect(() => parseAdminResetPasswordInput({ reason: "Motivo válido" })).toThrow(AuthError);

    // Motivo corto o largo -> 400
    expect(() =>
      parseAdminResetPasswordInput({ email: "a@example.invalid", reason: "1234" }),
    ).toThrow(AuthError);
    expect(() =>
      parseAdminResetPasswordInput({ email: "a@example.invalid", reason: "x".repeat(201) }),
    ).toThrow(AuthError);
  });

  it("parseChangePasswordInput exige 12..72 caracteres y que la nueva sea distinta a la actual", () => {
    expect(
      parseChangePasswordInput({
        currentPassword: "clave-actual-1234",
        newPassword: "clave-nueva-12345",
      }),
    ).toEqual({
      currentPassword: "clave-actual-1234",
      newPassword: "clave-nueva-12345",
    });

    expect(() =>
      parseChangePasswordInput({ currentPassword: "", newPassword: "clave-nueva-12345" }),
    ).toThrow(AuthError);
    expect(() =>
      parseChangePasswordInput({ currentPassword: "clave-actual-1234", newPassword: "corta" }),
    ).toThrow(AuthError);
    expect(() =>
      parseChangePasswordInput({
        currentPassword: "clave-actual-1234",
        newPassword: "a".repeat(73),
      }),
    ).toThrow(AuthError);
    try {
      parseChangePasswordInput({
        currentPassword: "misma-clave-1234",
        newPassword: "misma-clave-1234",
      });
      throw new Error("Debió rechazar contraseñas iguales");
    } catch (error) {
      expect(error).toBeInstanceOf(AuthError);
      expect((error as AuthError).status).toBe(422);
    }
  });

  it("SessionGuard bloquea con 403 PASSWORD_CHANGE_REQUIRED salvo GET /v1/auth/me, POST /v1/auth/logout y POST /v1/auth/change-password", async () => {
    const identity = {
      authenticate: () =>
        Promise.resolve({ userId: "u-1", sessionId: "s-1", mustChangePassword: true }),
    } as unknown as IdentityService;
    const guard = new SessionGuard(identity);

    const makeCtx = (method: string, path: string): ExecutionContext =>
      ({
        switchToHttp: () => ({
          getRequest: () =>
            ({
              method,
              path,
              url: path,
              headers: { authorization: "Bearer tok-1" },
            }) as unknown as AuthenticatedRequest,
        }),
      }) as unknown as ExecutionContext;

    await expect(guard.canActivate(makeCtx("GET", "/v1/auth/me"))).resolves.toBe(true);
    await expect(guard.canActivate(makeCtx("POST", "/v1/auth/logout"))).resolves.toBe(true);
    await expect(guard.canActivate(makeCtx("POST", "/v1/auth/change-password"))).resolves.toBe(
      true,
    );

    for (const [method, path] of [
      ["GET", "/v1/branches/mine"],
      ["POST", "/v1/orders"],
      ["GET", "/v1/couriers/me"],
    ] as const) {
      await expect(guard.canActivate(makeCtx(method, path))).rejects.toMatchObject({
        status: 403,
        response: {
          code: PASSWORD_CHANGE_REQUIRED_CODE,
          message: PASSWORD_CHANGE_REQUIRED_MESSAGE,
        },
      });
    }
  });

  it("AdminGuard y PlatformRolesGuard bloquean con 403 PASSWORD_CHANGE_REQUIRED cuando mustChangePassword es true", async () => {
    const identity = {
      authenticate: () =>
        Promise.resolve({ userId: "adm-1", sessionId: "s-1", mustChangePassword: true }),
    } as unknown as IdentityService;
    const database = {
      pool: { query: () => Promise.resolve({ rows: [{ role: "SUPERADMIN" }], rowCount: 1 }) },
    } as unknown as Database;
    const reflector = new Reflector();

    const adminGuard = new AdminGuard(identity, database, reflector);
    const platformGuard = new PlatformRolesGuard(identity, database, reflector);
    const handler = (): void => undefined;
    const ctx = {
      getClass: () => AdminController,
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: "Bearer tok" } }) as unknown as AdminRequest,
      }),
    } as unknown as ExecutionContext;

    await expect(adminGuard.canActivate(ctx)).rejects.toMatchObject({
      status: 403,
      response: { code: PASSWORD_CHANGE_REQUIRED_CODE },
    });
    await expect(platformGuard.canActivate(ctx)).rejects.toMatchObject({
      status: 403,
      response: { code: PASSWORD_CHANGE_REQUIRED_CODE },
    });
  });

  it("RestaurantMemberGuard bloquea con 403 PASSWORD_CHANGE_REQUIRED sin consultar restaurantes cuando mustChangePassword es true y permite cuando es false", async () => {
    const restaurantId = "55555555-5555-4555-8555-555555555555";
    let findForMemberCalls = 0;
    const restaurants = {
      findForMember: () => {
        findForMemberCalls += 1;
        return Promise.resolve({ id: restaurantId, tradeName: "Local 055b" });
      },
    } as unknown as RestaurantRepository;
    const reflector = new Reflector();
    const handler = (): void => undefined;

    const blockedRequest = {
      headers: { authorization: "Bearer tok-forced" },
      params: { id: restaurantId },
    } as unknown as RestaurantRequest;
    const blockedCtx = {
      getClass: () => AdminController,
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => blockedRequest,
      }),
    } as unknown as ExecutionContext;
    const forcedIdentity = {
      authenticate: () =>
        Promise.resolve({ userId: "owner-1", sessionId: "s-1", mustChangePassword: true }),
    } as unknown as IdentityService;

    const blockedGuard = new RestaurantMemberGuard(forcedIdentity, restaurants, reflector);
    await expect(blockedGuard.canActivate(blockedCtx)).rejects.toMatchObject({
      status: 403,
      response: {
        code: PASSWORD_CHANGE_REQUIRED_CODE,
        message: PASSWORD_CHANGE_REQUIRED_MESSAGE,
      },
    });
    expect(findForMemberCalls).toBe(0);
    expect(blockedRequest.auth).toBeUndefined();
    expect(blockedRequest.restaurant).toBeUndefined();

    const allowedRequest = {
      headers: { authorization: "Bearer tok-ok" },
      params: { id: restaurantId },
    } as unknown as RestaurantRequest;
    const allowedCtx = {
      getClass: () => AdminController,
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => allowedRequest,
      }),
    } as unknown as ExecutionContext;
    const okIdentity = {
      authenticate: () =>
        Promise.resolve({ userId: "owner-1", sessionId: "s-2", mustChangePassword: false }),
    } as unknown as IdentityService;

    const allowedGuard = new RestaurantMemberGuard(okIdentity, restaurants, reflector);
    await expect(allowedGuard.canActivate(allowedCtx)).resolves.toBe(true);
    expect(findForMemberCalls).toBe(1);
    expect(allowedRequest.auth).toEqual({
      userId: "owner-1",
      sessionId: "s-2",
      mustChangePassword: false,
    });
    expect(allowedRequest.restaurant).toEqual({ id: restaurantId, tradeName: "Local 055b" });
  });

  it("ni el logger ni la auditoría reciben jamás la contraseña temporal ni la nueva contraseña en claro", async () => {
    const loggedCalls: string[] = [];
    const capture = (...args: unknown[]) => {
      loggedCalls.push(args.map((a) => String(a)).join(" "));
    };
    const origConsoleLog = console.log;
    const origConsoleWarn = console.warn;
    const origConsoleError = console.error;

    Logger.overrideLogger({
      log: capture,
      warn: capture,
      error: capture,
      debug: capture,
      verbose: capture,
    });
    console.log = capture;
    console.warn = capture;
    console.error = capture;

    const capturedRepoArgs: unknown[] = [];
    const capturedAudit: unknown[] = [];
    const initialHash = await hashPassword("clave-inicial-segura");

    try {
      const repo = {
        findByEmail: () =>
          Promise.resolve({
            id: "target-user-1",
            email: "local@example.invalid",
            phoneE164: null,
            status: "ACTIVE",
            mustChangePassword: false,
            passwordHash: initialHash,
          }),
        resetPasswordByAdmin: (args: unknown) => {
          capturedRepoArgs.push(args);
          return Promise.resolve(true);
        },
        findSession: () =>
          Promise.resolve({
            id: "sess-1",
            userId: "target-user-1",
            client: "WEB",
            revokedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
            userStatus: "ACTIVE",
            mustChangePassword: true,
          }),
        findStoredById: () =>
          Promise.resolve({
            id: "target-user-1",
            email: "local@example.invalid",
            phoneE164: null,
            status: "ACTIVE",
            mustChangePassword: true,
            passwordHash: initialHash,
          }),
        changePasswordForUser: (args: unknown) => {
          capturedRepoArgs.push(args);
          return Promise.resolve(true);
        },
      } as unknown as IdentityRepository;

      const audit = {
        record: (entry: unknown) => {
          capturedAudit.push(entry);
          return Promise.resolve();
        },
      } as unknown as AuditRecorder;

      const service = new IdentityService(repo, audit);
      const { temporaryPassword } = await service.resetPasswordByAdmin({
        actorId: "admin-1",
        email: "local@example.invalid",
        phoneE164: null,
        reason: "Verificado telefónicamente",
      });

      const newPlaintext = "NuevaClaveSecreta2026";
      await service.changePassword(
        { authorization: "Bearer token-simulado" },
        { currentPassword: "clave-inicial-segura", newPassword: newPlaintext },
      );

      const allLogs = loggedCalls.join("\n");
      const allAuditAndRepo = JSON.stringify({ capturedAudit, capturedRepoArgs });
      expect(allLogs).not.toContain(temporaryPassword);
      expect(allLogs).not.toContain(newPlaintext);
      expect(allAuditAndRepo).not.toContain(temporaryPassword);
      expect(allAuditAndRepo).not.toContain(newPlaintext);
      expect(allAuditAndRepo).not.toContain("clave-inicial-segura");
    } finally {
      Logger.overrideLogger(true);
      console.log = origConsoleLog;
      console.warn = origConsoleWarn;
      console.error = origConsoleError;
    }
  });

  it("AdminController.resetUserPassword aplica rate limit por administrador con 429 y Retry-After", async () => {
    const headers = new Map<string, string>();
    const response = {
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
    } as unknown as Response;

    const rateLimit = {
      consume: () => Promise.resolve({ allowed: false, count: 11, retryAfterSeconds: 1800 }),
    } as unknown as RateLimitService;

    const controller = new AdminController(
      {} as Database,
      {} as AuditRecorder,
      {} as RestaurantRepository,
      {} as IdentityService,
      rateLimit,
    );

    const req = {
      adminRole: "SUPERADMIN",
      auth: { userId: "super-1", sessionId: "s-1" },
    } as unknown as AdminRequest;

    await expect(
      controller.resetUserPassword(
        { email: "usuario@example.invalid", reason: "Solicitud verificada" },
        req,
        response,
      ),
    ).rejects.toMatchObject({ status: 429 });

    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("retry-after")).toBe("1800");
  });
});

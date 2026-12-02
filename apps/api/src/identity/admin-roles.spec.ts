import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AdminController as OperationsAdminController } from "../admin/admin.controller.js";
import type { Database } from "../database.js";
import { AdminOrdersController } from "../orders/orders.controller.js";
import { PoliciesController } from "../policies/policies.controller.js";
import { PrivacyController } from "../privacy/privacy.controller.js";
import { SubscriptionAdminController } from "../subscriptions/subscriptions.controller.js";
import { TariffsController } from "../tariffs/tariffs.controller.js";
import { VerificationAdminController } from "../verification/verification-admin.controller.js";
import { AdminController } from "./admin.controller.js";
import {
  ADMIN_DENY_STATUS_METADATA_KEY,
  ADMIN_ROLES_METADATA_KEY,
  ADMIN_ROLE_FORBIDDEN_CODE,
  PLATFORM_ROLES,
  forbiddenAdminRole,
  hasAllowedAdminRole,
  type PlatformRole,
} from "./admin-roles.js";
import { AdminGuard, PlatformRolesGuard, type AdminRequest } from "./admin.guard.js";
import type { IdentityService } from "./identity.service.js";

function makeContext(
  controllerClass: new (...args: never[]) => unknown,
  methodName: string,
): { context: ExecutionContext; request: AdminRequest } {
  const request: AdminRequest = { headers: { authorization: "Bearer token-1" } } as AdminRequest;
  const handler = (controllerClass.prototype as Record<string, unknown>)[methodName];
  if (typeof handler !== "function") {
    throw new Error(`Método ${methodName} no existe en ${controllerClass.name}`);
  }
  const context = {
    getClass: () => controllerClass,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
  return { context, request };
}

function makeGuardDeps(
  role: PlatformRole | null,
  authenticated = true,
): {
  identity: IdentityService;
  database: Database;
  reflector: Reflector;
} {
  return {
    identity: {
      authenticate: () =>
        Promise.resolve(authenticated ? { userId: "user-1", sessionId: "sess-1" } : null),
    } as unknown as IdentityService,
    database: {
      pool: {
        query: () =>
          Promise.resolve({
            rows: role === null ? [] : [{ role }],
            rowCount: role === null ? 0 : 1,
          }),
      },
    } as unknown as Database,
    reflector: new Reflector(),
  };
}

describe("matriz declarativa de roles admin @AdminRoles + AdminGuard/PlatformRolesGuard (ORDEN 031, D02b+D08a)", () => {
  it("forbiddenAdminRole devuelve 403 con código ADMIN_ROLE_FORBIDDEN", () => {
    const err = forbiddenAdminRole();
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getStatus()).toBe(403);
    expect(err.getResponse()).toMatchObject({ code: ADMIN_ROLE_FORBIDDEN_CODE });
  });

  it("hasAllowedAdminRole valida estrictamente contra los roles permitidos", () => {
    expect(hasAllowedAdminRole("SUPERADMIN", ["SUPERADMIN"])).toBe(true);
    expect(hasAllowedAdminRole("OPERATIONS", ["SUPERADMIN"])).toBe(false);
    expect(hasAllowedAdminRole("SECURITY", ["SUPERADMIN", "OPERATIONS"])).toBe(false);
    expect(hasAllowedAdminRole("REVIEWER", ["SUPERADMIN", "OPERATIONS", "REVIEWER"])).toBe(true);
    expect(hasAllowedAdminRole(undefined, PLATFORM_ROLES)).toBe(false);
  });

  it("declara los roles exactos en los metadatos de todos los endpoints con AdminGuard y verifica acceso/bloqueo", async () => {
    const adminGuardCases: Array<{
      label: string;
      ctrl: new (...args: never[]) => unknown;
      method: string;
      allowed: readonly PlatformRole[];
      denyStatus?: 403 | 404;
    }> = [
      {
        label: "GET /v1/admin/me",
        ctrl: AdminController,
        method: "me",
        allowed: ["SUPERADMIN", "REVIEWER", "OPERATIONS", "SECURITY"],
      },
      {
        label: "PATCH /v1/admin/profiles/:userId",
        ctrl: AdminController,
        method: "changeRole",
        allowed: ["SUPERADMIN"],
        denyStatus: 404,
      },
      {
        label: "GET /v1/admin/restaurants",
        ctrl: AdminController,
        method: "listRestaurants",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/restaurants/:id/activate",
        ctrl: AdminController,
        method: "activateRestaurant",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/restaurants/:id/return",
        ctrl: AdminController,
        method: "returnRestaurant",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/users/reset-password",
        ctrl: AdminController,
        method: "resetUserPassword",
        allowed: ["SUPERADMIN"],
      },
      {
        label: "POST /v1/admin/tariffs/versions",
        ctrl: TariffsController,
        method: "createVersion",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/tariffs/zones",
        ctrl: TariffsController,
        method: "addZone",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/tariffs/rules",
        ctrl: TariffsController,
        method: "addRule",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/tariffs/publish",
        ctrl: TariffsController,
        method: "publish",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/tariffs/quote",
        ctrl: TariffsController,
        method: "quote",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/policies",
        ctrl: PoliciesController,
        method: "create",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/policies/publish",
        ctrl: PoliciesController,
        method: "publish",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/plans",
        ctrl: SubscriptionAdminController,
        method: "createPlan",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/subscriptions",
        ctrl: SubscriptionAdminController,
        method: "open",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/subscriptions/advance",
        ctrl: SubscriptionAdminController,
        method: "advance",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        label: "POST /v1/admin/declarations/:id/acknowledge",
        ctrl: SubscriptionAdminController,
        method: "acknowledge",
        allowed: ["SUPERADMIN", "OPERATIONS", "REVIEWER"],
      },
      {
        label: "POST /v1/legal-documents (D08a solo SUPERADMIN)",
        ctrl: PrivacyController,
        method: "publish",
        allowed: ["SUPERADMIN"],
      },
      {
        label: "POST /v1/admin/legal-documents/drafts (ORDEN 036 solo SUPERADMIN)",
        ctrl: PrivacyController,
        method: "createDraft",
        allowed: ["SUPERADMIN"],
      },
      {
        label: "POST /v1/admin/legal-documents/:id/publish (ORDEN 036 solo SUPERADMIN)",
        ctrl: PrivacyController,
        method: "publishDraft",
        allowed: ["SUPERADMIN"],
      },
    ];

    const reflector = new Reflector();
    for (const item of adminGuardCases) {
      const { context } = makeContext(item.ctrl, item.method);
      const declared = reflector.getAllAndOverride<readonly PlatformRole[]>(
        ADMIN_ROLES_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      );
      expect(declared).toEqual(item.allowed);

      const denyStatus = reflector.getAllAndOverride<403 | 404 | undefined>(
        ADMIN_DENY_STATUS_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      );
      expect(denyStatus).toBe(item.denyStatus);

      for (const role of PLATFORM_ROLES) {
        const deps = makeGuardDeps(role);
        const guard = new AdminGuard(deps.identity, deps.database, deps.reflector);
        const exec = makeContext(item.ctrl, item.method);
        if (item.allowed.includes(role)) {
          await expect(guard.canActivate(exec.context)).resolves.toBe(true);
          expect(exec.request.adminRole).toBe(role);
        } else if (item.denyStatus === 404) {
          await expect(guard.canActivate(exec.context)).rejects.toThrow(NotFoundException);
        } else {
          await expect(guard.canActivate(exec.context)).rejects.toMatchObject({
            status: 403,
            response: { code: ADMIN_ROLE_FORBIDDEN_CODE },
          });
        }
      }

      // Usuario no-admin sigue recibiendo 404 en AdminGuard
      const nonAdminDeps = makeGuardDeps(null);
      const nonAdminGuard = new AdminGuard(
        nonAdminDeps.identity,
        nonAdminDeps.database,
        nonAdminDeps.reflector,
      );
      await expect(
        nonAdminGuard.canActivate(makeContext(item.ctrl, item.method).context),
      ).rejects.toThrow(NotFoundException);

      // Sin sesión recibe 401
      const unauthDeps = makeGuardDeps(null, false);
      const unauthGuard = new AdminGuard(
        unauthDeps.identity,
        unauthDeps.database,
        unauthDeps.reflector,
      );
      await expect(
        unauthGuard.canActivate(makeContext(item.ctrl, item.method).context),
      ).rejects.toThrow(UnauthorizedException);
    }
  });

  it("aplica PlatformRolesGuard (403 a no-admin y a roles no autorizados) en suspensión/stats y casos de verificación", async () => {
    const platformGuardCases: Array<{
      ctrl: new (...args: never[]) => unknown;
      method: string;
      allowed: readonly PlatformRole[];
    }> = [
      {
        ctrl: OperationsAdminController,
        method: "suspendCourier",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        ctrl: OperationsAdminController,
        method: "reinstateCourier",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        ctrl: OperationsAdminController,
        method: "suspendRestaurant",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        ctrl: OperationsAdminController,
        method: "reinstateRestaurant",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      {
        ctrl: OperationsAdminController,
        method: "getStats",
        allowed: ["SUPERADMIN", "OPERATIONS"],
      },
      { ctrl: VerificationAdminController, method: "list", allowed: ["SUPERADMIN", "REVIEWER"] },
      { ctrl: VerificationAdminController, method: "decide", allowed: ["SUPERADMIN", "REVIEWER"] },
      { ctrl: PrivacyController, method: "listAdminDsr", allowed: ["SUPERADMIN", "SECURITY"] },
      { ctrl: AdminOrdersController, method: "getOne", allowed: ["SUPERADMIN", "OPERATIONS"] },
      { ctrl: AdminOrdersController, method: "cancel", allowed: ["SUPERADMIN", "OPERATIONS"] },
    ];

    for (const item of platformGuardCases) {
      for (const role of PLATFORM_ROLES) {
        const deps = makeGuardDeps(role);
        const guard = new PlatformRolesGuard(deps.identity, deps.database, deps.reflector);
        const exec = makeContext(item.ctrl, item.method);
        if (item.allowed.includes(role)) {
          await expect(guard.canActivate(exec.context)).resolves.toBe(true);
        } else {
          await expect(guard.canActivate(exec.context)).rejects.toMatchObject({
            status: 403,
            response: { code: ADMIN_ROLE_FORBIDDEN_CODE },
          });
        }
      }

      // No-admin también recibe 403 en PlatformRolesGuard
      const nonAdminDeps = makeGuardDeps(null);
      const nonAdminGuard = new PlatformRolesGuard(
        nonAdminDeps.identity,
        nonAdminDeps.database,
        nonAdminDeps.reflector,
      );
      await expect(
        nonAdminGuard.canActivate(makeContext(item.ctrl, item.method).context),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: ADMIN_ROLE_FORBIDDEN_CODE },
      });
    }
  });

  it("falla cerrado (403) si un endpoint con AdminGuard omite @AdminRoles", async () => {
    class UndecoratedController {
      action(): void {}
    }
    const deps = makeGuardDeps("SUPERADMIN");
    const guard = new AdminGuard(deps.identity, deps.database, deps.reflector);
    await expect(
      guard.canActivate(makeContext(UndecoratedController, "action").context),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: ADMIN_ROLE_FORBIDDEN_CODE },
    });
  });
});

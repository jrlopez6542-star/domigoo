import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "../app/api/proxy/[...path]/route.js";
import { canAccessSection, canManageAdminAccounts } from "./admin-roles.js";
import {
  ADMIN_PASSWORD_RESET_REASON_MAX,
  ADMIN_PASSWORD_RESET_REASON_MIN,
  buildAdminResetPasswordPayload,
  TEMP_PASSWORD_NOTICE,
  validateAdminChangePasswordFields,
} from "./contracts.js";

describe("ORDEN 055 — Restablecimiento admin, sección Cuentas y cambio obligatorio", () => {
  it("habilita Cuentas únicamente para SUPERADMIN", () => {
    expect(canManageAdminAccounts("SUPERADMIN")).toBe(true);
    expect(canManageAdminAccounts("OPERATIONS")).toBe(false);
    expect(canManageAdminAccounts("REVIEWER")).toBe(false);
    expect(canManageAdminAccounts("SECURITY")).toBe(false);
    expect(canManageAdminAccounts(null)).toBe(false);

    expect(canAccessSection("SUPERADMIN", "accounts")).toBe(true);
    expect(canAccessSection("OPERATIONS", "accounts")).toBe(false);
    expect(canAccessSection("REVIEWER", "accounts")).toBe(false);
    expect(canAccessSection("SECURITY", "accounts")).toBe(false);
  });

  it("buildAdminResetPasswordPayload construye email o phoneE164 y valida motivo (5..200)", () => {
    expect(ADMIN_PASSWORD_RESET_REASON_MIN).toBe(5);
    expect(ADMIN_PASSWORD_RESET_REASON_MAX).toBe(200);

    expect(buildAdminResetPasswordPayload("", "Motivo válido")).toBeNull();
    expect(buildAdminResetPasswordPayload("user@example.invalid", "1234")).toBeNull();
    expect(buildAdminResetPasswordPayload("user@example.invalid", "a".repeat(201))).toBeNull();

    expect(buildAdminResetPasswordPayload("  user@example.invalid ", "  Verificado  ")).toEqual({
      email: "user@example.invalid",
      reason: "Verificado",
    });
    expect(buildAdminResetPasswordPayload("+573001112233", "Verificado por llamada")).toEqual({
      phoneE164: "+573001112233",
      reason: "Verificado por llamada",
    });
  });

  it("validateAdminChangePasswordFields valida longitud, coincidencia y diferencia con la actual", () => {
    expect(
      validateAdminChangePasswordFields({
        currentPassword: "",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "NuevaClaveSegura123",
      }),
    ).toEqual({ ok: false, message: "Ingresa tu contraseña actual." });

    expect(
      validateAdminChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "corta",
        confirmPassword: "corta",
      }).ok,
    ).toBe(false);

    expect(
      validateAdminChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "OtraClaveDistinta123",
      }),
    ).toEqual({ ok: false, message: "La confirmación no coincide con la nueva contraseña." });

    expect(
      validateAdminChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "ClaveActual12345",
        confirmPassword: "ClaveActual12345",
      }),
    ).toEqual({ ok: false, message: "La nueva contraseña debe ser distinta de la actual." });

    expect(
      validateAdminChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "NuevaClaveSegura123",
      }),
    ).toEqual({
      ok: true,
      payload: { currentPassword: "ClaveActual12345", newPassword: "NuevaClaveSegura123" },
    });
  });

  it("proxy admin permite solo POST auth/change-password y POST admin/users/reset-password", async () => {
    const originalFetch = globalThis.fetch;
    const called: Array<{ method: string; path: string }> = [];
    globalThis.fetch = (input, init) => {
      const parsed = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      called.push({ method: init?.method ?? "GET", path: parsed.pathname });
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    try {
      const changeRes = await POST(
        new NextRequest("http://localhost:3002/api/proxy/auth/change-password", {
          method: "POST",
          body: JSON.stringify({ currentPassword: "a", newPassword: "b" }),
        }),
        { params: Promise.resolve({ path: ["auth", "change-password"] }) },
      );
      expect(changeRes.status).toBe(200);

      const resetRes = await POST(
        new NextRequest("http://localhost:3002/api/proxy/admin/users/reset-password", {
          method: "POST",
          body: JSON.stringify({ email: "a@example.invalid", reason: "Verificado" }),
        }),
        { params: Promise.resolve({ path: ["admin", "users", "reset-password"] }) },
      );
      expect(resetRes.status).toBe(200);

      expect(called).toEqual([
        { method: "POST", path: "/v1/auth/change-password" },
        { method: "POST", path: "/v1/admin/users/reset-password" },
      ]);

      // Otros métodos sobre esas rutas u otras subrutas de admin/users se bloquean con 404
      for (const reqPromise of [
        GET(new NextRequest("http://localhost:3002/api/proxy/auth/change-password"), {
          params: Promise.resolve({ path: ["auth", "change-password"] }),
        }),
        GET(new NextRequest("http://localhost:3002/api/proxy/admin/users/reset-password"), {
          params: Promise.resolve({ path: ["admin", "users", "reset-password"] }),
        }),
        DELETE(
          new NextRequest("http://localhost:3002/api/proxy/admin/users/reset-password", {
            method: "DELETE",
          }),
          { params: Promise.resolve({ path: ["admin", "users", "reset-password"] }) },
        ),
        PATCH(
          new NextRequest("http://localhost:3002/api/proxy/admin/users/u-1", { method: "PATCH" }),
          { params: Promise.resolve({ path: ["admin", "users", "u-1"] }) },
        ),
      ]) {
        const res = await reqPromise;
        expect(res.status).toBe(404);
      }
      expect(called).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("admin-portal.tsx incluye aviso exacto de contraseña temporal y descarte al cerrar/salir", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/admin-portal.tsx"),
      "utf8",
    );
    expect(TEMP_PASSWORD_NOTICE).toBe(
      "Entrégala por un canal seguro. El usuario deberá cambiarla al ingresar. No se vuelve a mostrar.",
    );
    expect(source).toContain("TEMP_PASSWORD_NOTICE");
    expect(source).toContain('data-testid="admin-force-change-password-screen"');
    expect(source).toContain('data-testid="admin-temp-password-box"');
    expect(source).toContain('if (activeSection !== "accounts")');
  });
});

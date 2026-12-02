import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST } from "../app/api/proxy/[...path]/route.js";
import {
  isPasswordChangeRequiredError,
  PASSWORD_CHANGE_REQUIRED_CODE,
  ProxyError,
} from "./api-client.js";
import { validateChangePasswordFields } from "./password-change.js";

describe("ORDEN 055 — Cambio de contraseña obligatorio y voluntario en web", () => {
  it("validateChangePasswordFields valida longitud (12..72), coincidencia y diferencia con la actual", () => {
    expect(
      validateChangePasswordFields({
        currentPassword: "",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "NuevaClaveSegura123",
      }),
    ).toEqual({ ok: false, message: "Ingresa tu contraseña actual." });

    expect(
      validateChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "corta123",
        confirmPassword: "corta123",
      }).ok,
    ).toBe(false);

    expect(
      validateChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "a".repeat(73),
        confirmPassword: "a".repeat(73),
      }).ok,
    ).toBe(false);

    expect(
      validateChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "DistintaClave12345",
      }),
    ).toEqual({ ok: false, message: "La confirmación no coincide con la nueva contraseña." });

    expect(
      validateChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "ClaveActual12345",
        confirmPassword: "ClaveActual12345",
      }),
    ).toEqual({ ok: false, message: "La nueva contraseña debe ser distinta de la actual." });

    expect(
      validateChangePasswordFields({
        currentPassword: "ClaveActual12345",
        newPassword: "NuevaClaveSegura123",
        confirmPassword: "NuevaClaveSegura123",
      }),
    ).toEqual({
      ok: true,
      payload: {
        currentPassword: "ClaveActual12345",
        newPassword: "NuevaClaveSegura123",
      },
    });
  });

  it("isPasswordChangeRequiredError identifica exclusivamente 403 PASSWORD_CHANGE_REQUIRED", () => {
    expect(
      isPasswordChangeRequiredError(
        new ProxyError("Debes cambiar tu contraseña", 403, PASSWORD_CHANGE_REQUIRED_CODE),
      ),
    ).toBe(true);
    expect(isPasswordChangeRequiredError(new ProxyError("Prohibido", 403, "OTHER"))).toBe(false);
    expect(
      isPasswordChangeRequiredError(new ProxyError("No", 401, PASSWORD_CHANGE_REQUIRED_CODE)),
    ).toBe(false);
    expect(isPasswordChangeRequiredError(new Error("otro"))).toBe(false);
  });

  it("proxy web permite auth/change-password y sigue bloqueando rutas admin/users/reset-password con 404", async () => {
    const originalFetch = globalThis.fetch;
    const called: string[] = [];
    globalThis.fetch = (input) => {
      const parsed = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      called.push(parsed.pathname);
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, mustChangePassword: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    try {
      const allowed = await POST(
        new NextRequest("http://localhost:3000/api/proxy/auth/change-password", {
          method: "POST",
          body: JSON.stringify({ currentPassword: "a", newPassword: "b" }),
        }),
        { params: Promise.resolve({ path: ["auth", "change-password"] }) },
      );
      expect(allowed.status).toBe(200);
      expect(called).toEqual(["/v1/auth/change-password"]);

      const blocked = await POST(
        new NextRequest("http://localhost:3000/api/proxy/admin/users/reset-password", {
          method: "POST",
          body: JSON.stringify({ email: "a@example.invalid", reason: "prueba" }),
        }),
        { params: Promise.resolve({ path: ["admin", "users", "reset-password"] }) },
      );
      expect(blocked.status).toBe(404);
      expect(called).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("portales web conectan ForceChangePasswordScreen y opción voluntaria en Cuenta", () => {
    for (const file of [
      "src/components/restaurant-portal.tsx",
      "src/components/courier-portal.tsx",
      "src/components/client-portal.tsx",
    ]) {
      const source = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
      expect(source).toContain("ForceChangePasswordScreen");
      expect(source).toContain("PASSWORD_CHANGE_REQUIRED_EVENT");
      expect(source).toContain('data-testid="voluntary-change-password-section"');
    }
  });
});

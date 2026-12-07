import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route.js";
import {
  ADMIN_ROLES,
  ADMIN_ROLE_FORBIDDEN_FALLBACK,
  adminRoleLabel,
  canAccessSection,
  canLoadAdminStats,
  dsrActionLabel,
  dsrStatusLabel,
  dsrTypeLabel,
  formatAdminApiError,
  getAdminSectionsForRole,
  getInitialSectionForRole,
  parseAdminRole,
} from "./admin-roles.js";

describe("ORDEN 032 - Navegación admin por rol y acceso con /admin/me (D02b)", () => {
  it("resuelve la matriz exacta de secciones permitidas y sección inicial para los 4 roles y sin perfil", () => {
    expect(getAdminSectionsForRole("SUPERADMIN")).toEqual([
      "stats",
      "restaurants",
      "verification",
      "subscriptions",
      "privacy",
      "accounts",
      "legal",
      "system",
    ]);
    expect(canAccessSection("SUPERADMIN", "legal")).toBe(true);
    // Estado del sistema: solo SUPERADMIN y OPERATIONS, igual que @AdminRoles del controlador API.
    expect(canAccessSection("SUPERADMIN", "system")).toBe(true);
    expect(canAccessSection("OPERATIONS", "system")).toBe(true);
    for (const role of ["SECURITY", "REVIEWER", null] as const) {
      expect(canAccessSection(role, "system")).toBe(false);
    }
    for (const role of ["OPERATIONS", "SECURITY", "REVIEWER", null] as const) {
      expect(canAccessSection(role, "legal")).toBe(false);
    }
    expect(getInitialSectionForRole("SUPERADMIN")).toBe("stats");
    expect(canLoadAdminStats("SUPERADMIN")).toBe(true);

    expect(getAdminSectionsForRole("OPERATIONS")).toEqual([
      "stats",
      "restaurants",
      "subscriptions",
      "system",
    ]);
    expect(getInitialSectionForRole("OPERATIONS")).toBe("stats");
    expect(canLoadAdminStats("OPERATIONS")).toBe(true);
    expect(canAccessSection("OPERATIONS", "restaurants")).toBe(true);
    expect(canAccessSection("OPERATIONS", "verification")).toBe(false);
    expect(canAccessSection("OPERATIONS", "privacy")).toBe(false);
    expect(canAccessSection("OPERATIONS", "accounts")).toBe(false);

    expect(getAdminSectionsForRole("SECURITY")).toEqual(["privacy"]);
    expect(getInitialSectionForRole("SECURITY")).toBe("privacy");
    expect(canLoadAdminStats("SECURITY")).toBe(false);
    expect(canAccessSection("SECURITY", "stats")).toBe(false);
    expect(canAccessSection("SECURITY", "restaurants")).toBe(false);
    expect(canAccessSection("SECURITY", "verification")).toBe(false);
    expect(canAccessSection("SECURITY", "subscriptions")).toBe(false);
    expect(canAccessSection("SECURITY", "accounts")).toBe(false);
    expect(canAccessSection("SECURITY", "privacy")).toBe(true);

    expect(getAdminSectionsForRole("REVIEWER")).toEqual(["verification", "subscriptions"]);
    expect(getInitialSectionForRole("REVIEWER")).toBe("verification");
    expect(canLoadAdminStats("REVIEWER")).toBe(false);
    expect(canAccessSection("REVIEWER", "stats")).toBe(false);
    expect(canAccessSection("REVIEWER", "restaurants")).toBe(false);
    expect(canAccessSection("REVIEWER", "privacy")).toBe(false);
    expect(canAccessSection("REVIEWER", "accounts")).toBe(false);
    expect(canAccessSection("REVIEWER", "verification")).toBe(true);
    expect(canAccessSection("REVIEWER", "subscriptions")).toBe(true);

    // Sin perfil admin
    expect(getAdminSectionsForRole(null)).toEqual([]);
    expect(getAdminSectionsForRole(undefined)).toEqual([]);
    expect(getInitialSectionForRole(null)).toBeNull();
    expect(canLoadAdminStats(null)).toBe(false);
  });

  it("parseAdminRole acepta solo los 4 roles válidos y rechaza otros valores", () => {
    for (const role of ADMIN_ROLES) {
      expect(parseAdminRole(role)).toBe(role);
      expect(adminRoleLabel(role)).not.toMatch(/\([A-Z_]{3,}\)/);
    }
    expect(parseAdminRole("ADMIN")).toBeNull();
    expect(parseAdminRole("")).toBeNull();
    expect(parseAdminRole(null)).toBeNull();
    expect(parseAdminRole(undefined)).toBeNull();
  });

  it("formatAdminApiError devuelve mensajes claros en español ante 403 ADMIN_ROLE_FORBIDDEN y 401", () => {
    expect(
      formatAdminApiError(403, {
        code: "ADMIN_ROLE_FORBIDDEN",
        message: "No tienes permisos para realizar esta acción",
      }),
    ).toBe("No tienes permisos para realizar esta acción");

    expect(formatAdminApiError(403, { code: "ADMIN_ROLE_FORBIDDEN" })).toBe(
      ADMIN_ROLE_FORBIDDEN_FALLBACK,
    );
    expect(formatAdminApiError(403, null)).toBe(ADMIN_ROLE_FORBIDDEN_FALLBACK);
    expect(formatAdminApiError(401, null)).toContain("sesión administrativa expiró");
    expect(formatAdminApiError(500, null)).toBe("Error 500");
  });

  it("etiquetas de habeas data en español sin códigos técnicos entre paréntesis", () => {
    for (const type of ["ACCESS", "CORRECTION", "DELETION", "REVOCATION", "COMPLAINT"]) {
      expect(dsrTypeLabel(type)).not.toBe(type);
      expect(dsrTypeLabel(type)).not.toMatch(/\([A-Z_]{3,}\)/);
    }
    for (const status of ["OPEN", "COMPLETED", "DENIED"]) {
      expect(dsrStatusLabel(status)).not.toBe(status);
      expect(dsrStatusLabel(status)).not.toMatch(/\([A-Z_]{3,}\)/);
    }
    expect(dsrActionLabel("COMPLETE")).toBe("Completar solicitud");
    expect(dsrActionLabel("DENY")).toBe("Rechazar solicitud");
  });

  it("proxy admin permite admin/me, admin/data-subject-requests y data-subject-requests/:id/process sin abrir otras rutas", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiBaseUrl = process.env["NEXT_PUBLIC_API_BASE_URL"];
    process.env["NEXT_PUBLIC_API_BASE_URL"] = "https://api.domigoo.test";
    const calledUrls: string[] = [];
    globalThis.fetch = (input) => {
      calledUrls.push(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };
    try {
      const meReq = new NextRequest("http://localhost:3002/api/proxy/admin/me", { method: "GET" });
      const meRes = await GET(meReq, { params: Promise.resolve({ path: ["admin", "me"] }) });
      expect(meRes.status).toBe(200);

      const listReq = new NextRequest(
        "http://localhost:3002/api/proxy/admin/data-subject-requests",
        { method: "GET" },
      );
      const listRes = await GET(listReq, {
        params: Promise.resolve({ path: ["admin", "data-subject-requests"] }),
      });
      expect(listRes.status).toBe(200);

      const procReq = new NextRequest(
        "http://localhost:3002/api/proxy/data-subject-requests/dsr-1/process",
        {
          method: "POST",
          body: JSON.stringify({ action: "COMPLETE" }),
        },
      );
      const procRes = await POST(procReq, {
        params: Promise.resolve({ path: ["data-subject-requests", "dsr-1", "process"] }),
      });
      expect(procRes.status).toBe(200);

      expect(calledUrls.map((u) => new URL(u).pathname)).toEqual([
        "/v1/admin/me",
        "/v1/admin/data-subject-requests",
        "/v1/data-subject-requests/dsr-1/process",
      ]);

      // Rutas no autorizadas siguen bloqueadas con 404
      const blocked = await GET(
        new NextRequest("http://localhost:3002/api/proxy/legal-documents", { method: "GET" }),
        { params: Promise.resolve({ path: ["legal-documents"] }) },
      );
      expect(blocked.status).toBe(404);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalApiBaseUrl === undefined) {
        delete process.env["NEXT_PUBLIC_API_BASE_URL"];
      } else {
        process.env["NEXT_PUBLIC_API_BASE_URL"] = originalApiBaseUrl;
      }
    }
  });

  it("admin-portal.tsx decide el acceso vía admin/me y codifica dsrId con encodeURIComponent", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/admin-portal.tsx"),
      "utf8",
    );
    expect(source).toContain('callProxy<{ role?: unknown } | null>("admin/me", "GET")');
    expect(source).toContain("encodeURIComponent(dsrId.trim())");
    expect(source).toContain("canLoadAdminStats(role)");
  });
});

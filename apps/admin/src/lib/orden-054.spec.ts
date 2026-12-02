import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "../app/api/proxy/[...path]/route.js";
import { canAccessSection, canManageAdminRestaurants } from "./admin-roles.js";
import {
  ADMIN_RESTAURANT_RETURN_REASON_MAX,
  ADMIN_RESTAURANT_RETURN_REASON_MIN,
  adminRestaurantStatusLabel,
  buildAdminReturnRestaurantPayload,
  formatRelativeAgeEs,
  mergeUniqueAdminRestaurants,
  type AdminRestaurantItem,
} from "./contracts.js";

describe("ORDEN 054 - Bandeja admin de restaurantes en revisión", () => {
  it("habilita la sección Restaurantes solo para SUPERADMIN y OPERATIONS", () => {
    expect(canManageAdminRestaurants("SUPERADMIN")).toBe(true);
    expect(canManageAdminRestaurants("OPERATIONS")).toBe(true);
    expect(canManageAdminRestaurants("REVIEWER")).toBe(false);
    expect(canManageAdminRestaurants("SECURITY")).toBe(false);
    expect(canManageAdminRestaurants(null)).toBe(false);
    expect(canManageAdminRestaurants(undefined)).toBe(false);

    expect(canAccessSection("SUPERADMIN", "restaurants")).toBe(true);
    expect(canAccessSection("OPERATIONS", "restaurants")).toBe(true);
    expect(canAccessSection("REVIEWER", "restaurants")).toBe(false);
    expect(canAccessSection("SECURITY", "restaurants")).toBe(false);
  });

  it("valida el motivo de devolución (5 a 300 caracteres) y limpia espacios", () => {
    expect(ADMIN_RESTAURANT_RETURN_REASON_MIN).toBe(5);
    expect(ADMIN_RESTAURANT_RETURN_REASON_MAX).toBe(300);

    expect(buildAdminReturnRestaurantPayload("")).toBeNull();
    expect(buildAdminReturnRestaurantPayload("    ")).toBeNull();
    expect(buildAdminReturnRestaurantPayload("1234")).toBeNull();
    expect(buildAdminReturnRestaurantPayload("  1234  ")).toBeNull();
    expect(buildAdminReturnRestaurantPayload("a".repeat(301))).toBeNull();

    expect(buildAdminReturnRestaurantPayload("  Falta horario  ")).toEqual({
      reason: "Falta horario",
    });
    expect(buildAdminReturnRestaurantPayload("a".repeat(300))).toEqual({
      reason: "a".repeat(300),
    });
  });

  it("formatea antigüedad legible y etiquetas de estado en español sin códigos técnicos", () => {
    const now = new Date("2026-12-02T17:00:00.000Z");
    expect(formatRelativeAgeEs("2026-12-02T16:59:45.000Z", now)).toBe("hace menos de 1 min");
    expect(formatRelativeAgeEs("2026-12-02T16:45:00.000Z", now)).toBe("hace 15 min");
    expect(formatRelativeAgeEs("2026-12-02T15:00:00.000Z", now)).toBe("hace 2 h");
    expect(formatRelativeAgeEs("2026-11-29T17:00:00.000Z", now)).toBe("hace 3 d");
    expect(formatRelativeAgeEs(null, now)).toBe("Sin fecha");
    expect(formatRelativeAgeEs("fecha-invalida", now)).toBe("Sin fecha");

    expect(adminRestaurantStatusLabel("PENDING_REVIEW")).toBe("En revisión");
    expect(adminRestaurantStatusLabel("DRAFT")).toBe("En borrador");
    expect(adminRestaurantStatusLabel("ACTIVE")).toBe("Activo");
  });

  it("proxy admin permite solo GET admin/restaurants y POST admin/restaurants/:id/(activate|return)", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiBaseUrl = process.env["NEXT_PUBLIC_API_BASE_URL"];
    process.env["NEXT_PUBLIC_API_BASE_URL"] = "https://api.domigoo.test";
    const called: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (input, init) => {
      called.push({
        method: init?.method ?? "GET",
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      });
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    try {
      const listRes = await GET(
        new NextRequest("http://localhost:3002/api/proxy/admin/restaurants?status=PENDING_REVIEW", {
          method: "GET",
        }),
        { params: Promise.resolve({ path: ["admin", "restaurants"] }) },
      );
      expect(listRes.status).toBe(200);

      const activateRes = await POST(
        new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1/activate", {
          method: "POST",
        }),
        { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1", "activate"] }) },
      );
      expect(activateRes.status).toBe(200);

      const returnRes = await POST(
        new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1/return", {
          method: "POST",
          body: JSON.stringify({ reason: "Completa el horario" }),
        }),
        { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1", "return"] }) },
      );
      expect(returnRes.status).toBe(200);

      expect(
        called.map(({ method, url }) => {
          const parsed = new URL(url);
          return { method, path: `${parsed.pathname}${parsed.search}` };
        }),
      ).toEqual([
        {
          method: "GET",
          path: "/v1/admin/restaurants?status=PENDING_REVIEW",
        },
        {
          method: "POST",
          path: "/v1/admin/restaurants/rest-1/activate",
        },
        {
          method: "POST",
          path: "/v1/admin/restaurants/rest-1/return",
        },
      ]);

      // Métodos y subrutas no autorizadas se rechazan con 404 sin llamar al upstream
      const blockedCases = [
        POST(
          new NextRequest("http://localhost:3002/api/proxy/admin/restaurants", { method: "POST" }),
          { params: Promise.resolve({ path: ["admin", "restaurants"] }) },
        ),
        GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1/activate", {
            method: "GET",
          }),
          { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1", "activate"] }) },
        ),
        DELETE(
          new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1/return", {
            method: "DELETE",
          }),
          { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1", "return"] }) },
        ),
        PATCH(
          new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1", {
            method: "PATCH",
          }),
          { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1"] }) },
        ),
        POST(
          new NextRequest("http://localhost:3002/api/proxy/admin/restaurants/rest-1/suspend", {
            method: "POST",
          }),
          { params: Promise.resolve({ path: ["admin", "restaurants", "rest-1", "suspend"] }) },
        ),
      ];
      for (const promise of blockedCases) {
        const res = await promise;
        expect(res.status).toBe(404);
      }
      expect(called).toHaveLength(3);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalApiBaseUrl === undefined) {
        delete process.env["NEXT_PUBLIC_API_BASE_URL"];
      } else {
        process.env["NEXT_PUBLIC_API_BASE_URL"] = originalApiBaseUrl;
      }
    }
  });

  it("mergeUniqueAdminRestaurants ignora ids ya presentes al anexar páginas (ORDEN 054b)", () => {
    const makeItem = (id: string, tradeName: string): AdminRestaurantItem => ({
      id,
      tradeName,
      legalName: `${tradeName} S.A.S.`,
      nit: "900540099",
      email: `${id}@example.invalid`,
      phoneE164: "+573001119999",
      status: "PENDING_REVIEW",
      createdAt: "2026-12-02T17:00:00.000Z",
      branches: [],
    });
    const r1 = makeItem("r-1", "Uno");
    const r2 = makeItem("r-2", "Dos");
    const r3 = makeItem("r-3", "Tres");

    const merged = mergeUniqueAdminRestaurants([r1, r2], [r2, r3, r3, r1]);
    expect(merged.map((item) => item.id)).toEqual(["r-1", "r-2", "r-3"]);
  });

  it("admin-portal.tsx incluye diálogos accesibles, textos exigidos y avisos de datos incompletos", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/admin-portal.tsx"),
      "utf8",
    );
    expect(source).toContain('role="dialog"');
    expect(source).toContain('aria-modal="true"');
    expect(source).toContain("Podrá recibir y publicar domicilios");
    expect(source).toContain("No hay restaurantes en revisión.");
    expect(source).toContain("Sin ubicación");
    expect(source).toContain("Sin horarios");
    expect(source).toContain("mergeUniqueAdminRestaurants(prev, page.restaurants)");
  });
});

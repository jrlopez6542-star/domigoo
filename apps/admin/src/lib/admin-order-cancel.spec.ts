import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route.js";
import { ADMIN_ROLES, canCancelAdminOrders } from "./admin-roles.js";
import {
  ADMIN_CANCELLABLE_ORDER_STATUSES,
  ADMIN_ORDER_CANCEL_REASON_MAX,
  buildAdminCancelOrderPayload,
  isAdminCancellableOrderStatus,
  normalizeAdminOrderId,
} from "./contracts.js";

describe("Cancelación administrativa de pedidos en el panel admin", () => {
  it("solo SUPERADMIN y OPERATIONS pueden cancelar (igual que @AdminRoles de POST /v1/admin/orders/:id/cancel)", () => {
    const allowed = ADMIN_ROLES.filter((role) => canCancelAdminOrders(role));
    expect(allowed).toEqual(["SUPERADMIN", "OPERATIONS"]);
    expect(canCancelAdminOrders("SECURITY")).toBe(false);
    expect(canCancelAdminOrders("REVIEWER")).toBe(false);
    expect(canCancelAdminOrders(null)).toBe(false);
    expect(canCancelAdminOrders(undefined)).toBe(false);
  });

  it("construye el cuerpo del contrato: motivo recortado, obligatorio y de 1 a 200 caracteres", () => {
    expect(buildAdminCancelOrderPayload("  Cliente no responde  ")).toEqual({
      reason: "Cliente no responde",
    });
    expect(buildAdminCancelOrderPayload("")).toBeNull();
    expect(buildAdminCancelOrderPayload("    ")).toBeNull();
    expect(buildAdminCancelOrderPayload("a".repeat(ADMIN_ORDER_CANCEL_REASON_MAX))).toEqual({
      reason: "a".repeat(ADMIN_ORDER_CANCEL_REASON_MAX),
    });
    expect(buildAdminCancelOrderPayload("a".repeat(ADMIN_ORDER_CANCEL_REASON_MAX + 1))).toBeNull();
  });

  it("ofrece cancelar solo desde los estados con flecha a CANCELLED_ADMIN (nunca DRAFT ni estados finales)", () => {
    expect([...ADMIN_CANCELLABLE_ORDER_STATUSES]).toEqual([
      "SEEKING_COURIER",
      "ACCEPTED",
      "ARRIVING_PICKUP",
      "AT_PICKUP",
      "PICKED_UP",
      "AT_DROPOFF",
    ]);
    for (const status of [
      "DRAFT",
      "DELIVERED",
      "EXPIRED",
      "FAILED",
      "CANCELLED_ADMIN",
      "CANCELLED_COURIER",
      "CANCELLED_RESTAURANT",
      "desconocido",
    ]) {
      expect(isAdminCancellableOrderStatus(status)).toBe(false);
    }
  });

  it("normaliza el identificador del pedido y rechaza separadores o caracteres de ruta", () => {
    expect(normalizeAdminOrderId(" 3f2b8c1e-aaaa-bbbb-cccc-1234567890ab ")).toBe(
      "3f2b8c1e-aaaa-bbbb-cccc-1234567890ab",
    );
    expect(normalizeAdminOrderId("")).toBeNull();
    expect(normalizeAdminOrderId("../stats")).toBeNull();
    expect(normalizeAdminOrderId("a/b")).toBeNull();
    expect(normalizeAdminOrderId("a b")).toBeNull();
    expect(normalizeAdminOrderId("x".repeat(65))).toBeNull();
  });

  describe("proxy admin", () => {
    const previousApi = process.env["API_BASE_URL"];
    const previousFetch = globalThis.fetch;
    let calls: Array<{ url: string; method: string; body: string | undefined }> = [];

    beforeAll(() => {
      process.env["API_BASE_URL"] = "http://127.0.0.1:3999";
    });

    beforeEach(() => {
      calls = [];
      globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      };
    });

    afterEach(() => {
      globalThis.fetch = previousFetch;
    });

    afterAll(() => {
      if (previousApi === undefined) {
        delete process.env["API_BASE_URL"];
      } else {
        process.env["API_BASE_URL"] = previousApi;
      }
    });

    async function viaProxy(method: "GET" | "POST", segments: string[], body?: unknown) {
      const request = new NextRequest(`http://127.0.0.1/api/proxy/${segments.join("/")}`, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const handler = method === "GET" ? GET : POST;
      return handler(request, { params: Promise.resolve({ path: segments }) });
    }

    it("reenvía solo GET admin/orders/:id y POST admin/orders/:id/cancel con el cuerpo del contrato", async () => {
      const lookup = await viaProxy("GET", ["admin", "orders", "ord-1"]);
      expect(lookup.status).toBe(200);
      const cancel = await viaProxy("POST", ["admin", "orders", "ord-1", "cancel"], {
        reason: "Cliente no responde",
      });
      expect(cancel.status).toBe(200);
      expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
        "GET /v1/admin/orders/ord-1",
        "POST /v1/admin/orders/ord-1/cancel",
      ]);
      expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({ reason: "Cliente no responde" });
    });

    it("sigue bloqueando con 404 el resto de admin/orders y las rutas de recorrido", async () => {
      const blocked: string[][] = [
        ["admin", "orders"],
        ["admin", "orders", "ord-1", "assign"],
        ["admin", "orders", "ord-1", "cancel", "extra"],
        ["admin", "orders", "ord-1", "events"],
        ["admin", "orders", "a/b"],
        ["admin", "orders", ".."],
        ["admin", "orders", "ord 1"],
        ["orders", "ord-1", "cancel"],
        ["admin", "couriers", "c-1", "suspend"],
      ];
      for (const segments of blocked) {
        const response = await viaProxy("POST", segments, { reason: "x" });
        expect(response.status).toBe(404);
      }
      expect(calls).toEqual([]);
    });
  });

  it("admin-portal.tsx condiciona la cancelación al rol y codifica el id del pedido", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/admin-portal.tsx"),
      "utf8",
    );
    expect(source).toContain("canCancelAdminOrders(adminRole)");
    expect(source).toContain("encodeURIComponent(cancelOrder.id)");
    expect(source).toContain("buildAdminCancelOrderPayload(cancelReason)");
  });
});

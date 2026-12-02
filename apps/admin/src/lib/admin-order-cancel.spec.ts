import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST, PUT } from "../app/api/proxy/[...path]/route.js";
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
    // Datos ficticios (dominio .invalid y teléfono de prueba), nunca datos reales.
    const FAKE_PII = {
      customerName: "Cliente Ficticio Prueba",
      customerPhone: "+57 300 000 0000",
      dropoffAddress: "Calle Falsa 123, Barrio Inventado",
    };
    const FULL_ADMIN_ORDER_VIEW = {
      id: "ord-1",
      referenceCode: "DOM-TEST-1",
      status: "ACCEPTED",
      foodAmountCop: 25000,
      deliveryFeeCop: 6000,
      paymentMethod: "CASH",
      ...FAKE_PII,
      pickupPin: "1234",
      assignedCourierId: "cou-1",
      events: [{ type: "ACCEPTED", note: FAKE_PII.dropoffAddress }],
    };
    const CANCEL_RESULT = {
      id: "ord-1",
      fromStatus: "ACCEPTED",
      toStatus: "CANCELLED_ADMIN",
      status: "CANCELLED_ADMIN",
    };
    let nextUpstream: { status: number; body: unknown } = { status: 200, body: {} };
    function upstreamFor(method: string, url: string): { status: number; body: unknown } {
      return method === "POST" && url.endsWith("/cancel")
        ? { status: 201, body: CANCEL_RESULT }
        : { status: 200, body: FULL_ADMIN_ORDER_VIEW };
    }

    beforeAll(() => {
      process.env["API_BASE_URL"] = "http://127.0.0.1:3999";
    });

    beforeEach(() => {
      calls = [];
      globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
        const href =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        nextUpstream = upstreamFor(init?.method ?? "GET", href);
        calls.push({
          url: href,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        return Promise.resolve(
          new Response(JSON.stringify(nextUpstream.body), {
            status: nextUpstream.status,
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

    async function viaProxy(
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
      segments: string[],
      body?: unknown,
    ) {
      const request = new NextRequest(`http://127.0.0.1/api/proxy/${segments.join("/")}`, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const handlers = { GET, POST, PATCH, PUT, DELETE };
      const handler = handlers[method];
      return handler(request, { params: Promise.resolve({ path: segments }) });
    }

    it("reenvía solo GET admin/orders/:id y POST admin/orders/:id/cancel con el cuerpo del contrato", async () => {
      const lookup = await viaProxy("GET", ["admin", "orders", "ord-1"]);
      expect(lookup.status).toBe(200);
      expect(await lookup.json()).toEqual({
        id: "ord-1",
        referenceCode: "DOM-TEST-1",
        status: "ACCEPTED",
      });
      const cancel = await viaProxy("POST", ["admin", "orders", "ord-1", "cancel"], {
        reason: "Cliente no responde",
      });
      expect(cancel.status).toBe(201);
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

  describe("H1: el proxy filtra la respuesta de consulta/cancelación con lista blanca", () => {
    const previousApi = process.env["API_BASE_URL"];
    const previousFetch = globalThis.fetch;
    let upstream: { status: number; body: unknown } = { status: 200, body: {} };
    let fetchCount = 0;
    const FAKE_PII = {
      customerName: "Cliente Ficticio Prueba",
      customerPhone: "+57 300 000 0000",
      dropoffAddress: "Calle Falsa 123, Barrio Inventado",
    };
    const FULL_VIEW = {
      id: "ord-1",
      referenceCode: "DOM-TEST-1",
      status: "ACCEPTED",
      foodAmountCop: 25000,
      deliveryFeeCop: 6000,
      paymentMethod: "CASH",
      ...FAKE_PII,
      pickupPin: "1234",
      assignedCourierId: "cou-1",
      events: [{ type: "ACCEPTED", note: FAKE_PII.dropoffAddress }],
    };

    beforeAll(() => {
      process.env["API_BASE_URL"] = "http://127.0.0.1:3999";
    });

    beforeEach(() => {
      fetchCount = 0;
      globalThis.fetch = () => {
        fetchCount += 1;
        return Promise.resolve(
          new Response(
            typeof upstream.body === "string" ? upstream.body : JSON.stringify(upstream.body),
            {
              status: upstream.status,
              headers: { "content-type": "application/json" },
            },
          ),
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

    function call(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", segments: string[]) {
      const request = new NextRequest(`http://127.0.0.1/api/proxy/${segments.join("/")}`, {
        method,
        ...(method !== "GET" ? { body: JSON.stringify({ reason: "Motivo de prueba" }) } : {}),
      });
      const handlers = { GET, POST, PATCH, PUT, DELETE };
      return handlers[method](request, { params: Promise.resolve({ path: segments }) });
    }

    function expectNoPii(text: string) {
      for (const value of [...Object.values(FAKE_PII), "1234", "cou-1", "25000", "CASH"]) {
        expect(text).not.toContain(value);
      }
      for (const key of [
        "customerName",
        "customerPhone",
        "dropoffAddress",
        "pickupPin",
        "events",
        "assignedCourierId",
        "paymentMethod",
        "foodAmountCop",
        "deliveryFeeCop",
      ]) {
        expect(text).not.toContain(key);
      }
    }

    it("GET admin/orders/:id devuelve solo id, referenceCode y status (sin nombre, teléfono ni dirección)", async () => {
      upstream = { status: 200, body: FULL_VIEW };
      const response = await call("GET", ["admin", "orders", "ord-1"]);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const text = await response.text();
      expectNoPii(text);
      expect(JSON.parse(text)).toEqual({
        id: "ord-1",
        referenceCode: "DOM-TEST-1",
        status: "ACCEPTED",
      });
    });

    it("POST admin/orders/:id/cancel devuelve solo id y status", async () => {
      upstream = {
        status: 201,
        body: {
          id: "ord-1",
          fromStatus: "ACCEPTED",
          toStatus: "CANCELLED_ADMIN",
          status: "CANCELLED_ADMIN",
          ...FAKE_PII,
        },
      };
      const response = await call("POST", ["admin", "orders", "ord-1", "cancel"]);
      expect(response.status).toBe(201);
      const text = await response.text();
      expectNoPii(text);
      expect(JSON.parse(text)).toEqual({ id: "ord-1", status: "CANCELLED_ADMIN" });
    });

    it("los errores de la API conservan el código y solo el mensaje (403 rol, 404, 422)", async () => {
      for (const status of [401, 403, 404, 422]) {
        upstream = { status, body: { message: "Mensaje de la API", ...FAKE_PII } };
        const response = await call("GET", ["admin", "orders", "ord-1"]);
        expect(response.status).toBe(status);
        const text = await response.text();
        expectNoPii(text);
        expect(JSON.parse(text)).toEqual({ message: "Mensaje de la API" });
      }
      upstream = {
        status: 422,
        body: { message: "No se puede cancelar el pedido en este estado" },
      };
      const cancel = await call("POST", ["admin", "orders", "ord-1", "cancel"]);
      expect(cancel.status).toBe(422);
      expect(await cancel.json()).toEqual({
        message: "No se puede cancelar el pedido en este estado",
      });
    });

    it("una respuesta 2xx inesperada o no JSON se convierte en 502 sin reenviar el cuerpo", async () => {
      upstream = { status: 200, body: { ...FAKE_PII } };
      const missingFields = await call("GET", ["admin", "orders", "ord-1"]);
      expect(missingFields.status).toBe(502);
      expectNoPii(await missingFields.text());
      upstream = { status: 200, body: `texto ${FAKE_PII.customerPhone}` };
      const notJson = await call("GET", ["admin", "orders", "ord-1"]);
      expect(notJson.status).toBe(502);
      expectNoPii(await notJson.text());
    });

    it("rechaza con 404 otros métodos sobre admin/orders sin llamar a la API", async () => {
      const cases: Array<["GET" | "POST" | "PATCH" | "PUT" | "DELETE", string[]]> = [
        ["POST", ["admin", "orders", "ord-1"]],
        ["PATCH", ["admin", "orders", "ord-1"]],
        ["PUT", ["admin", "orders", "ord-1"]],
        ["DELETE", ["admin", "orders", "ord-1"]],
        ["GET", ["admin", "orders", "ord-1", "cancel"]],
        ["PATCH", ["admin", "orders", "ord-1", "cancel"]],
        ["DELETE", ["admin", "orders", "ord-1", "cancel"]],
      ];
      for (const [method, segments] of cases) {
        const response = await call(method, segments);
        expect(response.status).toBe(404);
      }
      expect(fetchCount).toBe(0);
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

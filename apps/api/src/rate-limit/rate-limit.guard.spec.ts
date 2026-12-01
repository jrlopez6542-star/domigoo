import type { Request } from "express";
import {
  extractClientIp,
  normalizeRateLimitPath,
  RateLimitGuard,
  resolvePolicy,
} from "./rate-limit.guard.js";

function mockRequest(headers: Record<string, string | undefined>, ip = "127.0.0.1"): Request {
  return {
    headers,
    ip,
  } as unknown as Request;
}

describe("extractClientIp", () => {
  const originalSecret = process.env["PROXY_SHARED_SECRET"];

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env["PROXY_SHARED_SECRET"];
    } else {
      process.env["PROXY_SHARED_SECRET"] = originalSecret;
    }
  });

  it("confía en x-domigoo-client-ip cuando x-domigoo-proxy-secret coincide", () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-m47-test";
    const req = mockRequest(
      {
        "x-domigoo-client-ip": "203.0.113.45",
        "x-domigoo-proxy-secret": "proxy-secret-m47-test",
        "x-forwarded-for": "10.0.0.1",
      },
      "127.0.0.1",
    );

    expect(extractClientIp(req)).toBe("203.0.113.45");
  });

  it("ignora x-domigoo-client-ip cuando x-domigoo-proxy-secret es inválido", () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-m47-test";
    const req = mockRequest(
      {
        "x-domigoo-client-ip": "203.0.113.45",
        "x-domigoo-proxy-secret": "secreto-incorrecto",
        "x-forwarded-for": "198.51.100.77, 10.0.0.1",
      },
      "127.0.0.1",
    );

    expect(extractClientIp(req)).toBe("198.51.100.77");
  });

  it("ignora x-domigoo-client-ip cuando falta x-domigoo-proxy-secret", () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-m47-test";
    const req = mockRequest(
      {
        "x-domigoo-client-ip": "203.0.113.45",
        "x-forwarded-for": "198.51.100.88",
      },
      "127.0.0.1",
    );

    expect(extractClientIp(req)).toBe("198.51.100.88");
  });

  it("ignora x-domigoo-client-ip cuando PROXY_SHARED_SECRET no está configurado", () => {
    delete process.env["PROXY_SHARED_SECRET"];
    const req = mockRequest(
      {
        "x-domigoo-client-ip": "203.0.113.45",
        "x-domigoo-proxy-secret": "cualquier-cosa",
      },
      "192.0.2.15",
    );

    expect(extractClientIp(req)).toBe("192.0.2.15");
  });
});

describe("resolvePolicy", () => {
  const originalTrackingMax = process.env["RATE_LIMIT_TRACKING_MAX"];
  const originalOrdersMax = process.env["RATE_LIMIT_ORDERS_MAX"];
  const originalPublicDirectoryMax = process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];

  afterEach(() => {
    if (originalTrackingMax === undefined) {
      delete process.env["RATE_LIMIT_TRACKING_MAX"];
    } else {
      process.env["RATE_LIMIT_TRACKING_MAX"] = originalTrackingMax;
    }
    if (originalOrdersMax === undefined) {
      delete process.env["RATE_LIMIT_ORDERS_MAX"];
    } else {
      process.env["RATE_LIMIT_ORDERS_MAX"] = originalOrdersMax;
    }
    if (originalPublicDirectoryMax === undefined) {
      delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    } else {
      process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = originalPublicDirectoryMax;
    }
  });

  it("aplica rate limit a GET /v1/tracking/:token con bucket tracking y default 120", () => {
    delete process.env["RATE_LIMIT_TRACKING_MAX"];
    const policy = resolvePolicy("/v1/tracking/abc123token", "GET");
    expect(policy).not.toBeNull();
    expect(policy?.bucket).toBe("tracking");
    expect(policy?.limit).toBe(120);

    process.env["RATE_LIMIT_TRACKING_MAX"] = "240";
    expect(resolvePolicy("/v1/tracking/abc123token", "GET")?.limit).toBe(240);
  });

  it("aplica rate limit a POST /v1/courier-invitations/:token/accept en bucket sensitive", () => {
    const policy = resolvePolicy("/v1/courier-invitations/inv-tok-1/accept", "POST");
    expect(policy).not.toBeNull();
    expect(policy?.bucket).toBe("sensitive");
    expect(policy?.limit).toBe(30);
  });

  it("aplica rate limit a creación y publicación de pedidos con bucket orders y default 60", () => {
    delete process.env["RATE_LIMIT_ORDERS_MAX"];
    const createPolicy = resolvePolicy("/v1/orders", "POST");
    const publishPolicy = resolvePolicy("/v1/orders/ord-123/publish", "POST");
    expect(createPolicy?.bucket).toBe("orders");
    expect(createPolicy?.limit).toBe(60);
    expect(publishPolicy?.bucket).toBe("orders");
    expect(publishPolicy?.limit).toBe(60);

    process.env["RATE_LIMIT_ORDERS_MAX"] = "90";
    expect(resolvePolicy("/v1/orders", "POST")?.limit).toBe(90);
    expect(resolvePolicy("/v1/orders/ord-123/publish", "POST")?.limit).toBe(90);
  });

  it("aplica rate limit a GET /v1/public/restaurants con bucket public_directory y default 60", () => {
    delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    const policy = resolvePolicy("/v1/public/restaurants", "GET");
    expect(policy).not.toBeNull();
    expect(policy?.bucket).toBe("public_directory");
    expect(policy?.limit).toBe(60);

    process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"] = "25";
    expect(resolvePolicy("/v1/public/restaurants", "GET")?.limit).toBe(25);
    expect(resolvePolicy("/v1/public/restaurants", "POST")).toBeNull();
    expect(resolvePolicy("/v1/public/restaurants/abc", "GET")).toBeNull();
  });

  it("normaliza barras finales, mayúsculas y query string para todas las políticas", () => {
    delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    delete process.env["RATE_LIMIT_TRACKING_MAX"];
    delete process.env["RATE_LIMIT_ORDERS_MAX"];

    // public_directory
    expect(resolvePolicy("/v1/public/restaurants/", "GET")?.bucket).toBe("public_directory");
    expect(resolvePolicy("/v1/public/restaurants///", "GET")?.bucket).toBe("public_directory");
    expect(resolvePolicy("/V1/PUBLIC/RESTAURANTS", "GET")?.bucket).toBe("public_directory");
    expect(resolvePolicy("/V1/Public/Restaurants/?q=asados", "GET")?.bucket).toBe(
      "public_directory",
    );

    // auth y auth_session
    expect(resolvePolicy("/V1/AUTH/LOGIN/", "POST")?.bucket).toBe("auth");
    expect(resolvePolicy("/v1/auth/register///", "POST")?.bucket).toBe("auth");
    expect(resolvePolicy("/V1/AUTH/ME/", "GET")?.bucket).toBe("auth_session");
    expect(resolvePolicy("/V1/AUTH/LOGOUT///", "POST")?.bucket).toBe("auth_session");

    // tracking, orders y sensitive
    expect(resolvePolicy("/V1/TRACKING/AbC123/", "GET")?.bucket).toBe("tracking");
    expect(resolvePolicy("/V1/ORDERS/", "POST")?.bucket).toBe("orders");
    expect(resolvePolicy("/V1/ORDERS/ord-123/PUBLISH/", "POST")?.bucket).toBe("orders");
    expect(resolvePolicy("/V1/COURIERS/ME/DOCUMENTS/", "POST")?.bucket).toBe("sensitive");
    expect(resolvePolicy("/V1/COURIER-INVITATIONS/tok-1/ACCEPT/", "POST")?.bucket).toBe(
      "sensitive",
    );
    expect(resolvePolicy("/V1/ORDERS/ord-123/DELIVERY-PIN/", "POST")?.bucket).toBe("sensitive");
  });

  it("ORDEN 035: todas las variantes de /v1/public/restaurants (barra final, mayúsculas, query, doble barra y HEAD) caen en la misma llave de bucket", async () => {
    delete process.env["RATE_LIMIT_PUBLIC_DIRECTORY_MAX"];
    const consumedKeys: string[] = [];
    const guard = new RateLimitGuard({
      consume: (key: string) => {
        consumedKeys.push(key);
        return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
      },
    } as never);

    const variants: Array<{ path: string; method: string }> = [
      { path: "/v1/public/restaurants", method: "GET" },
      { path: "/v1/public/restaurants/", method: "GET" },
      { path: "/V1/Public/Restaurants", method: "GET" },
      { path: "/V1/Public/Restaurants/?q=asados&limit=10", method: "GET" },
      { path: "//v1//public/restaurants/?offset=0", method: "GET" },
      { path: "/v1/public/restaurants", method: "HEAD" },
      { path: "/V1/Public/Restaurants/", method: "HEAD" },
    ];

    for (const variant of variants) {
      expect(normalizeRateLimitPath(variant.path)).toBe("/v1/public/restaurants");
      expect(resolvePolicy(variant.path, variant.method)?.bucket).toBe("public_directory");
      const allowed = await guard.canActivate({
        getType: () => "http",
        switchToHttp: () => ({
          getRequest: () => ({
            path: variant.path.split("?", 1)[0],
            url: variant.path,
            method: variant.method,
            headers: { "x-forwarded-for": "198.51.100.35" },
            ip: "127.0.0.1",
          }),
          getResponse: () => ({ setHeader: () => undefined }),
        }),
      } as never);
      expect(allowed).toBe(true);
    }

    expect(consumedKeys).toHaveLength(variants.length);
    expect(new Set(consumedKeys)).toEqual(new Set(["rl:public_directory:198.51.100.35"]));
  });
});

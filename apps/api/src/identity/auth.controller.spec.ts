import type { Request, Response } from "express";
import { defaultPinEnv, type AppEnv } from "../config/env.js";
import { AuthController } from "./auth.controller.js";
import type { IdentityService } from "./identity.service.js";

function testEnv(): AppEnv {
  return {
    ...defaultPinEnv(),
    cookieSecure: false,
    databaseUrl: "postgresql://127.0.0.1/test",
    appName: "DOMIGOO",
    port: 3000,
    storageDir: "/tmp",
    billingEnabled: false,
    subscriptionTrialDays: 15,
    subscriptionPlaceholderPriceCop: 0,
  };
}

function registerBody(): Record<string, unknown> {
  return {
    email: "test@example.invalid",
    password: "clave-de-prueba-12",
    client: "WEB",
    consents: {
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
    },
  };
}

describe("AuthController.register IP extraction", () => {
  const originalSecret = process.env["PROXY_SHARED_SECRET"];

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env["PROXY_SHARED_SECRET"];
    } else {
      process.env["PROXY_SHARED_SECRET"] = originalSecret;
    }
  });

  function setup(captured: { ip?: string }): AuthController {
    const identity = {
      register: (_input: unknown, meta: { ip?: string; userAgent?: string }) => {
        if (meta.ip !== undefined) {
          captured.ip = meta.ip;
        } else {
          delete captured.ip;
        }
        return Promise.resolve({
          user: {
            id: "u-1",
            email: "test@example.invalid",
            phoneE164: null,
            status: "ACTIVE",
          },
          token: "tok-1",
          legalVersion: "2026-11",
          consentPurposes: ["TERMS", "PRIVACY_NOTICE"],
          consents: [],
        });
      },
    } as unknown as IdentityService;
    return new AuthController(identity, testEnv());
  }

  it("usa extractClientIp en register cuando el proxy comparte el secreto", async () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-g2-r1";
    const captured: { ip?: string } = {};
    const controller = setup(captured);
    const req = {
      ip: "127.0.0.1",
      headers: {
        "x-domigoo-client-ip": "203.0.113.77",
        "x-domigoo-proxy-secret": "proxy-secret-g2-r1",
        "user-agent": "JestTest/1.0",
      },
    } as unknown as Request;
    const res = { setHeader: () => undefined } as unknown as Response;

    await controller.register(registerBody(), req, res);

    expect(captured.ip).toBe("203.0.113.77");
  });

  it("no confía en x-domigoo-client-ip sin el secreto compartido", async () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-g2-r1";
    const captured: { ip?: string } = {};
    const controller = setup(captured);
    const req = {
      ip: "203.0.113.10",
      headers: {
        "x-domigoo-client-ip": "198.51.100.9",
        "user-agent": "JestTest/1.0",
      },
    } as unknown as Request;
    const res = { setHeader: () => undefined } as unknown as Response;

    await controller.register(registerBody(), req, res);

    expect(captured.ip).toBe("203.0.113.10");
  });

  it("no confía en x-domigoo-client-ip si el secreto no coincide", async () => {
    process.env["PROXY_SHARED_SECRET"] = "proxy-secret-g2-r1";
    const captured: { ip?: string } = {};
    const controller = setup(captured);
    const req = {
      ip: "203.0.113.10",
      headers: {
        "x-domigoo-client-ip": "198.51.100.9",
        "x-domigoo-proxy-secret": "secreto-incorrecto",
        "user-agent": "JestTest/1.0",
      },
    } as unknown as Request;
    const res = { setHeader: () => undefined } as unknown as Response;

    await controller.register(registerBody(), req, res);

    expect(captured.ip).toBe("203.0.113.10");
  });
});

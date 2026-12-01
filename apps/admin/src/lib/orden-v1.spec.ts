import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET } from "../app/api/proxy/[...path]/route.js";
import { resolveAdminUpstreamApiConfig } from "./env.js";

const ENV_KEYS = [
  "VERCEL_ENV",
  "API_BASE_URL",
  "PREVIEW_API_BASE_URL",
  "PREVIEW_API_BYPASS_SECRET",
  "VERCEL_AUTOMATION_BYPASS_SECRET",
] as const;

function withSavedEnv(fn: () => Promise<void> | void): Promise<void> {
  const saved = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of ENV_KEYS) {
        const prev = saved.get(key);
        if (prev === undefined) {
          Reflect.deleteProperty(process.env, key);
        } else {
          process.env[key] = prev;
        }
      }
    });
}

describe("ORDEN G1V1 + G1V1b (V1-a) — @domigoo/admin: Preview API + PREVIEW_API_BYPASS_SECRET solo en servidor y fallo cerrado 503", () => {
  it("resolveAdminUpstreamApiConfig selecciona URL y header por entorno sin caer nunca a producción ni usar VERCEL_AUTOMATION_BYPASS_SECRET en Preview", () => {
    const previewOk = resolveAdminUpstreamApiConfig({
      VERCEL_ENV: "preview",
      API_BASE_URL: "https://api-prod.example.invalid",
      PREVIEW_API_BASE_URL: "https://api-preview.example.invalid/",
      PREVIEW_API_BYPASS_SECRET: "bypass-secret-admin-123",
      VERCEL_AUTOMATION_BYPASS_SECRET: "admin-own-system-bypass-must-be-ignored",
    });
    expect(previewOk).toEqual({
      ok: true,
      mode: "preview",
      apiBaseUrl: "https://api-preview.example.invalid",
      headers: {
        "x-vercel-protection-bypass": "bypass-secret-admin-123",
      },
    });

    const missingUrl = resolveAdminUpstreamApiConfig({
      VERCEL_ENV: "preview",
      API_BASE_URL: "https://api-prod.example.invalid",
      PREVIEW_API_BYPASS_SECRET: "bypass-secret-admin-123",
    });
    expect(missingUrl).toMatchObject({
      ok: false,
      mode: "preview",
      status: 503,
      code: "PREVIEW_API_MISCONFIGURED",
      missing: ["PREVIEW_API_BASE_URL"],
    });

    const missingSecret = resolveAdminUpstreamApiConfig({
      VERCEL_ENV: "preview",
      API_BASE_URL: "https://api-prod.example.invalid",
      PREVIEW_API_BASE_URL: "https://api-preview.example.invalid",
    });
    expect(missingSecret).toMatchObject({
      ok: false,
      mode: "preview",
      status: 503,
      code: "PREVIEW_API_MISCONFIGURED",
      missing: ["PREVIEW_API_BYPASS_SECRET"],
    });

    // G1V1b: si solo existe la variable de sistema VERCEL_AUTOMATION_BYPASS_SECRET (sin PREVIEW_API_BYPASS_SECRET) -> 503
    const onlySystemVercelBypass = resolveAdminUpstreamApiConfig({
      VERCEL_ENV: "preview",
      API_BASE_URL: "https://api-prod.example.invalid",
      PREVIEW_API_BASE_URL: "https://api-preview.example.invalid",
      VERCEL_AUTOMATION_BYPASS_SECRET: "system-bypass-of-admin-project",
    });
    expect(onlySystemVercelBypass).toMatchObject({
      ok: false,
      mode: "preview",
      status: 503,
      code: "PREVIEW_API_MISCONFIGURED",
      missing: ["PREVIEW_API_BYPASS_SECRET"],
    });

    const prod = resolveAdminUpstreamApiConfig({
      VERCEL_ENV: "production",
      API_BASE_URL: "https://api-prod.example.invalid/",
      PREVIEW_API_BASE_URL: "https://api-preview.example.invalid",
      PREVIEW_API_BYPASS_SECRET: "should-not-be-used-in-prod",
    });
    expect(prod).toEqual({
      ok: true,
      mode: "production",
      apiBaseUrl: "https://api-prod.example.invalid",
      headers: {},
    });

    const localDefault = resolveAdminUpstreamApiConfig({});
    expect(localDefault).toEqual({
      ok: true,
      mode: "local",
      apiBaseUrl: "http://127.0.0.1:3001",
      headers: {},
    });
  });

  it("proxy /api/proxy en Preview usa PREVIEW_API_BASE_URL e inyecta PREVIEW_API_BYPASS_SECRET desde servidor ignorando headers del cliente", async () => {
    await withSavedEnv(async () => {
      const originalFetch = globalThis.fetch;
      const calls: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
          headers: new Headers(init?.headers),
        });
        return Promise.resolve(
          new Response(JSON.stringify({ role: "OPERATIONS" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      };

      try {
        process.env["VERCEL_ENV"] = "preview";
        process.env["API_BASE_URL"] = "https://api-prod.example.invalid";
        process.env["PREVIEW_API_BASE_URL"] = "https://api-preview.example.invalid";
        process.env["PREVIEW_API_BYPASS_SECRET"] = "server-only-bypass-secret-admin";
        process.env["VERCEL_AUTOMATION_BYPASS_SECRET"] =
          "admin-system-bypass-must-not-be-forwarded";

        const res = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", {
            method: "GET",
            headers: {
              "x-vercel-protection-bypass": "spoofed-client-header",
            },
          }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );

        expect(res.status).toBe(200);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://api-preview.example.invalid/v1/admin/me");
        expect(calls[0]?.headers.get("x-vercel-protection-bypass")).toBe(
          "server-only-bypass-secret-admin",
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  it("proxy /api/proxy en Preview falla cerrado con 503 si falta URL, falta secreto o solo existe VERCEL_AUTOMATION_BYPASS_SECRET, nunca llama producción ni imprime secretos", async () => {
    await withSavedEnv(async () => {
      const originalFetch = globalThis.fetch;
      const originalError = console.error;
      let fetchCount = 0;
      const loggedMessages: string[] = [];

      globalThis.fetch = () => {
        fetchCount += 1;
        return Promise.resolve(new Response("unexpected", { status: 200 }));
      };
      console.error = (...args: unknown[]) => {
        loggedMessages.push(args.map(String).join(" "));
      };

      try {
        const secretValue = "SUPER_SECRET_NEVER_LOG_ADMIN_992";
        const systemBypassValue = "SYSTEM_ADMIN_BYPASS_MUST_NOT_PASS_993";
        process.env["VERCEL_ENV"] = "preview";
        process.env["API_BASE_URL"] = "https://api-prod.example.invalid";
        delete process.env["PREVIEW_API_BASE_URL"];
        process.env["PREVIEW_API_BYPASS_SECRET"] = secretValue;

        const resMissingUrl = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", { method: "GET" }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );
        expect(resMissingUrl.status).toBe(503);
        const bodyMissingUrl = (await resMissingUrl.json()) as { code: string; message: string };
        expect(bodyMissingUrl.code).toBe("PREVIEW_API_MISCONFIGURED");
        expect(bodyMissingUrl.message).toContain("Preview");
        expect(fetchCount).toBe(0);

        process.env["PREVIEW_API_BASE_URL"] = "https://api-preview.example.invalid";
        delete process.env["PREVIEW_API_BYPASS_SECRET"];
        delete process.env["VERCEL_AUTOMATION_BYPASS_SECRET"];

        const resMissingSecret = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", { method: "GET" }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );
        expect(resMissingSecret.status).toBe(503);
        expect(fetchCount).toBe(0);

        // Solo existe la variable de sistema de Vercel del propio proyecto admin -> debe seguir dando 503
        process.env["VERCEL_AUTOMATION_BYPASS_SECRET"] = systemBypassValue;
        const resOnlySystemSecret = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", { method: "GET" }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );
        expect(resOnlySystemSecret.status).toBe(503);
        const bodyOnlySystem = (await resOnlySystemSecret.json()) as { code: string };
        expect(bodyOnlySystem.code).toBe("PREVIEW_API_MISCONFIGURED");
        expect(fetchCount).toBe(0);

        expect(loggedMessages.length).toBeGreaterThanOrEqual(3);
        for (const line of loggedMessages) {
          expect(line).not.toContain(secretValue);
          expect(line).not.toContain(systemBypassValue);
        }
      } finally {
        globalThis.fetch = originalFetch;
        console.error = originalError;
      }
    });
  });

  it("proxy /api/proxy en producción y local usa API_BASE_URL y no añade x-vercel-protection-bypass", async () => {
    await withSavedEnv(async () => {
      const originalFetch = globalThis.fetch;
      const calls: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
          headers: new Headers(init?.headers),
        });
        return Promise.resolve(
          new Response(JSON.stringify({ role: "SUPERADMIN" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      };

      try {
        process.env["VERCEL_ENV"] = "production";
        process.env["API_BASE_URL"] = "https://api-prod.example.invalid";
        process.env["PREVIEW_API_BASE_URL"] = "https://api-preview.example.invalid";
        process.env["PREVIEW_API_BYPASS_SECRET"] = "must-not-be-sent-in-prod";

        const prodRes = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", {
            method: "GET",
            headers: { "x-vercel-protection-bypass": "client-header" },
          }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );
        expect(prodRes.status).toBe(200);
        expect(calls[0]?.url).toBe("https://api-prod.example.invalid/v1/admin/me");
        expect(calls[0]?.headers.get("x-vercel-protection-bypass")).toBeNull();

        delete process.env["VERCEL_ENV"];
        delete process.env["API_BASE_URL"];
        const localRes = await GET(
          new NextRequest("http://localhost:3002/api/proxy/admin/me", { method: "GET" }),
          { params: Promise.resolve({ path: ["admin", "me"] }) },
        );
        expect(localRes.status).toBe(200);
        expect(calls[1]?.url).toBe("http://127.0.0.1:3001/v1/admin/me");
        expect(calls[1]?.headers.get("x-vercel-protection-bypass")).toBeNull();
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  it("no expone NEXT_PUBLIC_* para la API de Preview ni el secreto de bypass y no usa VERCEL_AUTOMATION_BYPASS_SECRET", () => {
    const envSource = fs.readFileSync(path.resolve(process.cwd(), "src/lib/env.ts"), "utf8");
    const proxySource = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/proxy/[...path]/route.ts"),
      "utf8",
    );
    for (const source of [envSource, proxySource]) {
      expect(source).not.toContain("NEXT_PUBLIC_PREVIEW_API");
      expect(source).not.toContain("NEXT_PUBLIC_VERCEL_AUTOMATION_BYPASS");
      expect(source).not.toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
    }
  });
});

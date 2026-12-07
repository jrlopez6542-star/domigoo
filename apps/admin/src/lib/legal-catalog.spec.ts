import { NextRequest } from "next/server";
import { GET } from "../app/api/legal/catalog/route.js";

const origin = "http://127.0.0.1:3002/api/legal/catalog";
const api = "https://api.domigoo.test";
const session = { cookie: "other=value; domigoo_session=fake-admin-session" };

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function json(value: unknown, status = 200) {
  return Response.json(value, { status });
}

describe("Catálogo legal administrativo de solo lectura", () => {
  const realFetch = globalThis.fetch;
  const env = process.env;

  beforeEach(() => {
    process.env = { NODE_ENV: "test", API_BASE_URL: api };
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = env;
  });

  it("no verifica ni entrega metadatos si no hay credencial; un encabezado de interfaz no da acceso", async () => {
    let calls = 0;
    globalThis.fetch = () => {
      calls += 1;
      return Promise.resolve(json({ role: "SUPERADMIN" }));
    };
    const response = await GET(
      new NextRequest(origin, { headers: { "x-domigoo-admin-session": "1" } }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("LEG-009");
    expect(calls).toBe(0);
  });

  it.each([
    ["OPERATIONS", 200, false, 403],
    ["SECURITY", 200, false, 403],
    ["REVIEWER", 200, false, 403],
    ["SUPERADMIN", 403, false, 403],
    ["SUPERADMIN", 200, true, 403],
    [null, 401, false, 401],
  ] as const)(
    "no entrega catálogo para %s, estado API %d, cambio obligatorio %s",
    async (role, status, mustChangePassword, expected) => {
      const urls: string[] = [];
      globalThis.fetch = (url) => {
        urls.push(requestUrl(url));
        return Promise.resolve(json({ role, mustChangePassword, secret: "upstream-body" }, status));
      };
      const response = await GET(new NextRequest(origin, { headers: session }));
      expect(response.status).toBe(expected);
      expect(await response.text()).not.toMatch(/LEG-009|LEG-010|upstream-body/);
      expect(urls).toEqual([`${api}/v1/admin/me`]);
    },
  );

  it("proyecta diez entradas 1.0 no vigentes y solo metadatos vigentes sin contenido", async () => {
    const requests: Array<{ url: string; headers: Headers; method: string | undefined }> = [];
    globalThis.fetch = (url, init) => {
      const dest = requestUrl(url);
      requests.push({ url: dest, headers: new Headers(init?.headers), method: init?.method });
      if (dest.endsWith("/history")) {
        return Promise.resolve(
          json({
            documents: [
              {
                kind: "TERMS",
                version: "0.0",
                status: "RETIRED",
                effectiveFrom: null,
                current: false,
                content: "do-not-return-text",
              },
            ],
            truncated: false,
          }),
        );
      }
      return Promise.resolve(
        dest.endsWith("/admin/me")
          ? json({ role: "SUPERADMIN", userId: "never-return-identity" })
          : json({
              documents: [
                {
                  id: "db-private-id",
                  kind: "TERMS",
                  version: "0.1",
                  contentHash: "abc",
                  content: "do-not-return-text",
                },
              ],
            }),
      );
    };
    const response = await GET(new NextRequest(origin, { headers: session }));
    const payload: unknown = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie, Authorization");
    expect(payload).toMatchObject({
      package: { version: "1.0", status: "NO_VIGENTE" },
      current: { state: "AVAILABLE", documents: [{ kind: "TERMS", version: "0.1" }] },
      history: {
        state: "AVAILABLE",
        documents: [
          { kind: "TERMS", version: "0.0", status: "RETIRED", effectiveFrom: null, current: false },
        ],
        truncated: false,
      },
    });
    const serialized = JSON.stringify(payload);
    expect(serialized.match(/LEG-0(?:0[1-9]|10)/g)).toHaveLength(10);
    expect(serialized).toMatch(/"code":"LEG-009","title":"[^"]+","access":"INTERNO"/);
    expect(serialized).toMatch(/"code":"LEG-010","title":"[^"]+","access":"INTERNO"/);
    expect(serialized).not.toMatch(
      /sha256|contentHash|futureKindCandidates|\.md|db-private-id|do-not-return-text|never-return-identity/,
    );
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [`${api}/v1/admin/me`, "GET"],
      [`${api}/v1/legal-documents/current`, "GET"],
      [`${api}/v1/admin/legal-documents/history`, "GET"],
    ]);
    expect(requests[0]?.headers.get("cookie")).toBe("domigoo_session=fake-admin-session");
    expect(requests[1]?.headers.get("cookie")).toBeNull();
    expect(requests[2]?.headers.get("cookie")).toBe("domigoo_session=fake-admin-session");
  });

  it("distingue lista confirmada vacía de un fallo de la API", async () => {
    let available = true;
    globalThis.fetch = (url) =>
      Promise.resolve(
        requestUrl(url).endsWith("/admin/me")
          ? json({ role: "SUPERADMIN" })
          : available
            ? json({ documents: [] })
            : json({ message: "internally sensitive" }, 503),
      );
    const request = () => new NextRequest(origin, { headers: session });
    const verified = await GET(request());
    expect(await verified.json()).toMatchObject({ current: { state: "AVAILABLE", documents: [] } });
    available = false;
    const unverified = await GET(request());
    expect(await unverified.json()).toMatchObject({
      current: { state: "UNAVAILABLE" },
      history: { state: "UNAVAILABLE" },
    });
  });

  it("falla cerrado si el Preview no tiene destino y autenticación de servicio", async () => {
    process.env["VERCEL_ENV"] = "preview";
    globalThis.fetch = () => {
      throw new Error("El catálogo no puede usar la API por defecto en Preview.");
    };
    const response = await GET(new NextRequest(origin, { headers: session }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("LEG-009");
  });
});

import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST, PUT } from "../app/api/proxy/[...path]/route.js";

describe("ORDEN 028 — Proxy web: solo permite GET public/restaurants y cierra cualquier otro public/*", () => {
  it("reenvía GET /api/proxy/public/restaurants con query string y bloquea métodos distintos y otros public/* con 404", async () => {
    const originalFetch = globalThis.fetch;
    const originalServerApiBaseUrl = process.env["API_BASE_URL"];
    process.env["API_BASE_URL"] = "https://api.domigoo.test";

    const fetched: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      fetched.push({
        method: init?.method ?? "GET",
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [
              {
                tradeName: "Asados de Prueba",
                branchName: "Centro",
                neighborhood: "Parque",
                whatsapp: "+573001234567",
              },
            ],
            total: 1,
            limit: 10,
            offset: 0,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
      );
    };

    try {
      const okRes = await GET(
        new NextRequest(
          "http://localhost:3000/api/proxy/public/restaurants?q=asados&limit=10&offset=0",
          { method: "GET" },
        ),
        { params: Promise.resolve({ path: ["public", "restaurants"] }) },
      );
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as {
        items: Array<Record<string, unknown>>;
        total: number;
      };
      expect(okBody.total).toBe(1);
      expect(okBody.items).toHaveLength(1);
      expect(fetched).toEqual([
        {
          method: "GET",
          url: "https://api.domigoo.test/v1/public/restaurants?q=asados&limit=10&offset=0",
        },
      ]);

      // Métodos distintos a GET en public/restaurants -> 404 sin tocar fetch
      const disallowedMethods: Array<{ handler: typeof GET; method: string }> = [
        { handler: POST, method: "POST" },
        { handler: PATCH, method: "PATCH" },
        { handler: PUT, method: "PUT" },
        { handler: DELETE, method: "DELETE" },
      ];
      for (const { handler, method } of disallowedMethods) {
        const res = await handler(
          new NextRequest("http://localhost:3000/api/proxy/public/restaurants", {
            method,
            body: "{}",
          }),
          { params: Promise.resolve({ path: ["public", "restaurants"] }) },
        );
        expect(res.status).toBe(404);
      }

      // Cualquier otro public/* (subrutas, ids, traversal) -> 404 sin tocar fetch
      const blockedPublicPaths: string[][] = [
        ["public"],
        ["public", "other"],
        ["public", "couriers"],
        ["public", "restaurants", "123"],
        ["public", "restaurants", "extra", "path"],
        ["public", "restaurants", ".."],
        ["public", "..", "restaurants"],
        ["public", "restaurants%2F123"],
      ];
      for (const segments of blockedPublicPaths) {
        const res = await GET(
          new NextRequest(`http://localhost:3000/api/proxy/${segments.join("/")}`, {
            method: "GET",
          }),
          { params: Promise.resolve({ path: segments }) },
        );
        expect(res.status).toBe(404);
      }

      expect(fetched).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalServerApiBaseUrl === undefined) {
        delete process.env["API_BASE_URL"];
      } else {
        process.env["API_BASE_URL"] = originalServerApiBaseUrl;
      }
    }
  });
});

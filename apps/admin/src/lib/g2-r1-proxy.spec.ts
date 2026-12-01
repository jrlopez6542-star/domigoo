import { NextRequest } from "next/server";
import { POST, GET } from "../app/api/proxy/[...path]/route";

type UpstreamCase = {
  status: number;
  body?: string | null;
  contentType?: string;
  setCookie?: string;
};

async function runProxy(
  method: "GET" | "POST",
  path: string[],
  upstream: UpstreamCase,
): Promise<Response> {
  const previousFetch = globalThis.fetch;
  const upstreamResponse = new Response(
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304
      ? null
      : (upstream.body ?? ""),
    {
      status: upstream.status,
      headers: {
        ...(upstream.contentType ? { "content-type": upstream.contentType } : {}),
        ...(upstream.setCookie ? { "set-cookie": upstream.setCookie } : {}),
      },
    },
  );
  globalThis.fetch = () => Promise.resolve(upstreamResponse);
  try {
    const url = `http://127.0.0.1/api/proxy/${path.join("/")}`;
    const request = new NextRequest(url, { method });
    const handler = method === "GET" ? GET : POST;
    return await handler(request, { params: Promise.resolve({ path }) });
  } finally {
    globalThis.fetch = previousFetch;
  }
}

describe("Admin proxy: cuerpos nulos 204/205/304", () => {
  const previousApi = process.env["API_BASE_URL"];

  beforeAll(() => {
    process.env["API_BASE_URL"] = "http://127.0.0.1:3999";
  });

  afterAll(() => {
    if (previousApi === undefined) {
      delete process.env["API_BASE_URL"];
    } else {
      process.env["API_BASE_URL"] = previousApi;
    }
  });

  it("reenvía logout 204 con cuerpo nulo y conserva set-cookie", async () => {
    const cookie = "domigoo_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax";
    const response = await runProxy("POST", ["auth", "logout"], {
      status: 204,
      setCookie: cookie,
    });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("set-cookie")).toBe(cookie);
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("reenvía 205 con cuerpo nulo y conserva set-cookie", async () => {
    const cookie = "domigoo_session=gone; Path=/";
    const response = await runProxy("POST", ["auth", "logout"], {
      status: 205,
      body: "should-be-ignored",
      contentType: "application/json",
      setCookie: cookie,
    });
    expect(response.status).toBe(205);
    expect(await response.text()).toBe("");
    expect(response.headers.get("set-cookie")).toBe(cookie);
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("reenvía 304 con cuerpo nulo", async () => {
    const response = await runProxy("GET", ["auth", "me"], {
      status: 304,
      body: "not-modified-body",
      contentType: "application/json",
    });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("conserva el cuerpo y el content-type en una respuesta 200", async () => {
    const response = await runProxy("GET", ["auth", "me"], {
      status: 200,
      body: '{"id":"u-1"}',
      contentType: "application/json; charset=utf-8",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"id":"u-1"}');
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });
});

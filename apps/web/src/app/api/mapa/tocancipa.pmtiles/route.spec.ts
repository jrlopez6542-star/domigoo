import { GET } from "./route";

const url = "https://domigoo-test.public.blob.vercel-storage.com/tocancipa.pmtiles";
const route = "https://web.example.invalid/api/mapa/tocancipa.pmtiles";
const originalFetch = globalThis.fetch;
let upstream: Response | undefined;
const requests: [RequestInfo | URL, RequestInit | undefined][] = [];
const original = process.env["NEXT_PUBLIC_MAP_TILES_URL"];

beforeEach(() => {
  process.env["NEXT_PUBLIC_MAP_TILES_URL"] = url;
  globalThis.fetch = (input, init) => {
    requests.push([input, init]);
    if (!upstream) throw new Error("Respuesta no configurada");
    return Promise.resolve(upstream);
  };
});

afterEach(() => {
  if (original === undefined) delete process.env["NEXT_PUBLIC_MAP_TILES_URL"];
  else process.env["NEXT_PUBLIC_MAP_TILES_URL"] = original;
  globalThis.fetch = originalFetch;
  upstream = undefined;
  requests.length = 0;
});

it("sirve un tramo acotado sin reenviar cookies o credenciales", async () => {
  upstream = new Response(new Uint8Array([1, 2]), {
    status: 206,
    headers: {
      "Content-Range": "bytes 1-2/9",
      "Content-Length": "2",
      ETag: '"archive"',
      "Set-Cookie": "ignored=1",
    },
  });
  const result = await GET(
    new Request(route, {
      headers: { Range: "bytes=1-2", Cookie: "user=fixture", Authorization: "Bearer fixture" },
    }),
  );
  expect(result.status).toBe(206);
  expect(result.headers.get("Content-Range")).toBe("bytes 1-2/9");
  expect(result.headers.get("ETag")).toBe('"archive"');
  expect(result.headers.get("Set-Cookie")).toBeNull();
  expect(Array.from(new Uint8Array(await result.arrayBuffer()))).toEqual([1, 2]);
  expect(requests).toEqual([
    [
      url,
      expect.objectContaining({
        credentials: "omit",
        redirect: "error",
        headers: { Range: "bytes=1-2" },
      }),
    ],
  ]);
});

it("no consulta el origen cuando el rango o alojamiento no son válidos", async () => {
  expect((await GET(new Request(route, { headers: { Range: "bytes=0-4000000" } }))).status).toBe(
    400,
  );
  process.env["NEXT_PUBLIC_MAP_TILES_URL"] = "https://unrelated.example.invalid/tocancipa.pmtiles";
  expect((await GET(new Request(route, { headers: { Range: "bytes=0-2" } }))).status).toBe(404);
  expect(requests).toHaveLength(0);
});

it("rechaza respuestas que no correspondan al rango solicitado", async () => {
  upstream = new Response(new Uint8Array([1, 2]), {
    status: 206,
    headers: { "Content-Range": "bytes 3-4/9", "Content-Length": "2" },
  });
  expect((await GET(new Request(route, { headers: { Range: "bytes=1-2" } }))).status).toBe(502);
});

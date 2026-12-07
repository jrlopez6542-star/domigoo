import { OsrmClient, parseOsrmRoute, readOsrmConfig, type FetchLike } from "./osrm.client.js";

const from = [-73.913, 4.965] as const;
const to = [-73.905, 4.958] as const;

const ok = (snap = 3) => ({
  code: "Ok",
  waypoints: [{ distance: snap }, { distance: 2 }],
  routes: [
    {
      distance: 4097.8,
      duration: 414.8,
      geometry: {
        type: "LineString",
        coordinates: [
          [-73.912984, 4.964985],
          [-73.91, 4.962],
          [-73.905013, 4.958],
        ],
      },
    },
  ],
});

function fakeFetch(responses: Array<{ status: number; body: unknown } | Error>) {
  const urls: string[] = [];
  const impl: FetchLike = (url) => {
    urls.push(url);
    const next = responses.shift() ?? new Error("sin respuesta");
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: () => Promise.resolve(next.body),
    });
  };
  return { impl, urls };
}

const config = {
  carUrl: "http://osrm-car:5000",
  bicycleUrl: "http://osrm-bicycle:5000",
  timeoutMs: 500,
};

describe("OSRM: configuración", () => {
  it("sin OSRM_URL el enrutamiento queda desactivado", () => {
    expect(readOsrmConfig({})).toEqual({ carUrl: null, bicycleUrl: null, timeoutMs: 2500 });
  });
  it("normaliza URLs y rechaza credenciales, consultas y protocolos raros", () => {
    expect(readOsrmConfig({ OSRM_URL: "http://127.0.0.1:5001/", OSRM_TIMEOUT_MS: "1000" })).toEqual(
      {
        carUrl: "http://127.0.0.1:5001",
        bicycleUrl: null,
        timeoutMs: 1000,
      },
    );
    for (const bad of ["ftp://x", "http://u:p@x", "http://x/?a=1", "no-url"]) {
      expect(() => readOsrmConfig({ OSRM_URL: bad })).toThrow();
    }
    expect(() => readOsrmConfig({ OSRM_TIMEOUT_MS: "50" })).toThrow();
  });
});

describe("OSRM: respuesta", () => {
  it("devuelve geometría por vías, distancia y duración redondeadas", () => {
    expect(parseOsrmRoute(ok())).toEqual({
      distanceMeters: 4098,
      durationSeconds: 415,
      geometry: [
        [-73.912984, 4.964985],
        [-73.91, 4.962],
        [-73.905013, 4.958],
      ],
    });
  });
  it.each([
    ["NoRoute", { code: "NoRoute", message: "Impossible route" }],
    ["NoSegment", { code: "NoSegment" }],
    ["punto lejos de la vía", ok(900)],
    ["sin geometría", { ...ok(), routes: [{ distance: 1, duration: 1 }] }],
    [
      "geometría de un punto",
      {
        ...ok(),
        routes: [
          {
            distance: 1,
            duration: 1,
            geometry: { type: "LineString", coordinates: [[-73.9, 4.9]] },
          },
        ],
      },
    ],
    [
      "coordenadas fuera de la región",
      {
        ...ok(),
        routes: [
          {
            distance: 1,
            duration: 1,
            geometry: {
              type: "LineString",
              coordinates: [
                [0, 0],
                [1, 1],
              ],
            },
          },
        ],
      },
    ],
    ["cuerpo inválido", "texto"],
  ])("sin ruta (%s) => null; nunca línea recta", (_label, body) => {
    expect(parseOsrmRoute(body)).toBeNull();
  });
});

describe("OSRM: cliente", () => {
  it("usa el perfil por vehículo y el servidor correcto", async () => {
    const { impl, urls } = fakeFetch([
      { status: 200, body: ok() },
      { status: 200, body: ok() },
    ]);
    const client = new OsrmClient(config, impl);
    await expect(client.route("car", from, to)).resolves.not.toBeNull();
    await expect(client.route("bicycle", from, to)).resolves.not.toBeNull();
    expect(urls[0]).toBe(
      "http://osrm-car:5000/route/v1/driving/-73.91300,4.96500;-73.90500,4.95800?overview=full&geometries=geojson&alternatives=false&steps=false",
    );
    expect(urls[1]).toMatch(/^http:\/\/osrm-bicycle:5000\/route\/v1\/cycling\//);
  });

  it("sin servidor de bicicleta usa el de car; sin OSRM_URL no consulta", async () => {
    const { impl, urls } = fakeFetch([{ status: 200, body: ok() }]);
    await new OsrmClient({ ...config, bicycleUrl: null }, impl).route("bicycle", from, to);
    expect(urls[0]).toMatch(/^http:\/\/osrm-car:5000\//);
    const off = new OsrmClient({ carUrl: null, bicycleUrl: null, timeoutMs: 500 }, impl);
    expect(off.enabled).toBe(false);
    await expect(off.route("car", from, to)).resolves.toBeNull();
    expect(urls).toHaveLength(1);
  });

  it("errores, 5xx y NoRoute (400) devuelven null", async () => {
    const { impl } = fakeFetch([
      new Error("ECONNREFUSED"),
      { status: 503, body: {} },
      { status: 400, body: { code: "NoRoute" } },
    ]);
    const client = new OsrmClient(config, impl);
    await expect(client.route("car", from, to)).resolves.toBeNull();
    await expect(client.route("car", [-73.92, 4.97], to)).resolves.toBeNull();
    await expect(client.route("car", [-73.93, 4.98], to)).resolves.toBeNull();
  });

  it("aborta al agotar el tiempo", async () => {
    const impl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new Error("AbortError"));
        });
      });
    const client = new OsrmClient({ ...config, timeoutMs: 200 }, impl);
    await expect(client.route("car", from, to)).resolves.toBeNull();
  });

  it("no consulta puntos fuera de la región ni inválidos", async () => {
    const { impl, urls } = fakeFetch([]);
    const client = new OsrmClient(config, impl);
    await expect(client.route("car", [0, 0], to)).resolves.toBeNull();
    await expect(client.route("car", [Number.NaN, 4.9], to)).resolves.toBeNull();
    expect(urls).toHaveLength(0);
  });

  it("reutiliza la ruta durante 30 s para el mismo par de puntos", async () => {
    const { impl, urls } = fakeFetch([{ status: 200, body: ok() }]);
    const client = new OsrmClient(config, impl);
    await client.route("car", from, to);
    await client.route("car", [from[0] + 0.000001, from[1]], to);
    expect(urls).toHaveLength(1);
  });
});

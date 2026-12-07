import type { OsrmClient, StreetRoute } from "./osrm.client.js";
import type { RouteContext } from "./routing.repository.js";
import {
  approxMinutes,
  legForStatus,
  profileForVehicle,
  publicGeometry,
  RoutingService,
} from "./routing.service.js";

const route = {
  distanceMeters: 4098,
  durationSeconds: 415,
  geometry: [
    [-73.913, 4.965],
    [-73.905, 4.958],
  ] as const,
};

function service(result: StreetRoute | null = route, enabled = true) {
  const calls: unknown[][] = [];
  const osrm = {
    enabled,
    route: (...args: unknown[]) => {
      calls.push(args);
      return Promise.resolve(result);
    },
  } as unknown as OsrmClient;
  return { routing: new RoutingService(osrm), calls };
}

const context = (overrides: Partial<RouteContext> = {}): RouteContext => ({
  status: "PICKED_UP",
  viewer: "COURIER",
  vehicleType: "MOTORCYCLE",
  pickup: [-73.91, 4.96],
  dropoff: [-73.905, 4.958],
  courier: [-73.913, 4.965],
  ...overrides,
});

describe("rutas por calles (OSRM) y ETA", () => {
  it("perfil: moto por car; bicicleta y eléctrico por bicycle", () => {
    expect(profileForVehicle("MOTORCYCLE")).toBe("car");
    expect(profileForVehicle(null)).toBe("car");
    expect(profileForVehicle("BICYCLE")).toBe("bicycle");
    expect(profileForVehicle("ELECTRIC")).toBe("bicycle");
  });

  it("tramo: recogida antes de recoger y entrega después", () => {
    expect(legForStatus("ACCEPTED")).toBe("PICKUP");
    expect(legForStatus("AT_PICKUP")).toBe("PICKUP");
    expect(legForStatus("AT_DROPOFF")).toBe("DROPOFF");
    expect(legForStatus("DELIVERED")).toBeNull();
    expect(legForStatus("SEEKING_COURIER")).toBeNull();
  });

  it("domiciliario: geometría, distancia y ETA hacia la parada correcta", async () => {
    const { routing, calls } = service();
    await expect(routing.forCourier(context({ status: "ACCEPTED" }))).resolves.toEqual({
      state: "AVAILABLE",
      leg: "PICKUP",
      distanceMeters: 4098,
      durationSeconds: 415,
      etaMinutes: 7,
      geometry: route.geometry,
    });
    expect(calls[0]).toEqual(["car", [-73.913, 4.965], [-73.91, 4.96]]);
    await routing.forCourier(context({ vehicleType: "ELECTRIC" }));
    expect(calls[1]).toEqual(["bicycle", [-73.913, 4.965], [-73.905, 4.958]]);
  });

  it("restaurante: solo ETA, sin geometría, distancia ni coordenadas", async () => {
    const { routing } = service();
    const view = await routing.forRestaurant(
      context({ viewer: "RESTAURANT", status: "ARRIVING_PICKUP" }),
    );
    expect(view).toEqual({ state: "AVAILABLE", leg: "PICKUP", etaMinutes: 7 });
  });

  // Decisión del dueño (07/12/2026, "Muestra la ruta completa en el seguimiento público"):
  // el enlace público muestra la ruta hasta la puerta, incluido el destino. Sustituye a la regla
  // anterior ("sin destino ni geometría"). Coordenadas a 4 decimales (~11 m) y solo camino a la
  // entrega; antes de recoger o al terminar no se expone nada.
  it("público (decisión 07/12/2026): ruta hasta la puerta con destino, redondeada a 4 decimales", async () => {
    const { routing, calls } = service({
      ...route,
      geometry: [
        [-73.913049, 4.965012],
        [-73.913041, 4.965008],
        [-73.90501, 4.95799],
      ],
    });
    const view = await routing.forPublic(
      context({ viewer: null, dropoff: [-73.9049876, 4.9580123] }),
    );
    expect(view).toEqual({
      state: "AVAILABLE",
      etaMinutesApprox: 10,
      route: {
        geometry: [
          [-73.913, 4.965],
          [-73.905, 4.958],
        ],
        destination: [-73.905, 4.958],
      },
    });
    expect(Object.keys(view).sort()).toEqual(["etaMinutesApprox", "route", "state"]);
    expect(calls).toHaveLength(1);
    expect(approxMinutes(30)).toBe(5);
    expect(approxMinutes(301)).toBe(10);
  });

  it("público: sin ruta antes de recoger ni con el pedido terminado o cancelado", async () => {
    const { routing, calls } = service();
    for (const status of ["AT_PICKUP", "ACCEPTED", "DELIVERED", "CANCELLED", "SEEKING_COURIER"]) {
      await expect(routing.forPublic(context({ viewer: null, status }))).resolves.toEqual({
        state: "NOT_STARTED",
      });
    }
    expect(calls).toHaveLength(0);
  });

  it("público: ninguna coordenada con más de 4 decimales", () => {
    const geometry = publicGeometry([
      [-73.123456789, 4.987654321],
      [-73.12346, 4.98765],
      [-73.2, 4.9],
    ]);
    expect(geometry).toEqual([
      [-73.1235, 4.9877],
      [-73.2, 4.9],
    ]);
    for (const [lon, lat] of geometry) {
      expect(Math.round(lon * 1e4) / 1e4).toBe(lon);
      expect(Math.round(lat * 1e4) / 1e4).toBe(lat);
    }
  });

  it("sin ruta por vías: Ruta no disponible (UNAVAILABLE), nunca línea recta", async () => {
    const { routing } = service(null);
    await expect(routing.forCourier(context())).resolves.toEqual({
      state: "UNAVAILABLE",
      leg: "DROPOFF",
      reason: "NO_ROUTE",
    });
    await expect(routing.forPublic(context({ viewer: null }))).resolves.toEqual({
      state: "UNAVAILABLE",
    });
  });

  it("sin ubicación fresca o sin servidor no consulta OSRM", async () => {
    const { routing, calls } = service();
    await expect(routing.forCourier(context({ courier: null }))).resolves.toMatchObject({
      state: "UNAVAILABLE",
      reason: "NO_LOCATION",
    });
    await expect(routing.forCourier(context({ status: "DELIVERED" }))).resolves.toEqual({
      state: "UNAVAILABLE",
      leg: null,
      reason: "NOT_ACTIVE",
    });
    const off = service(route, false);
    await expect(off.routing.forRestaurant(context())).resolves.toMatchObject({
      reason: "ROUTING_DISABLED",
    });
    expect(calls).toHaveLength(0);
    expect(off.calls).toHaveLength(0);
  });
});

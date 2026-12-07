import type { OsrmClient } from "./osrm.client.js";
import type { RouteContext } from "./routing.repository.js";
import {
  approxMinutes,
  legForStatus,
  profileForVehicle,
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

function service(result: typeof route | null = route, enabled = true) {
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

  it("público: solo minutos aproximados en entrega, sin destino ni geometría", async () => {
    const { routing, calls } = service();
    const view = await routing.forPublic(context({ viewer: null }));
    expect(view).toEqual({ state: "AVAILABLE", etaMinutesApprox: 10 });
    expect(Object.keys(view).sort()).toEqual(["etaMinutesApprox", "state"]);
    await expect(
      routing.forPublic(context({ viewer: null, status: "AT_PICKUP" })),
    ).resolves.toEqual({
      state: "NOT_STARTED",
    });
    expect(calls).toHaveLength(1);
    expect(approxMinutes(30)).toBe(5);
    expect(approxMinutes(301)).toBe(10);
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

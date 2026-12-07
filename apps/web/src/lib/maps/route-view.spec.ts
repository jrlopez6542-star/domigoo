import {
  courierRouteText,
  formatDistance,
  publicEtaText,
  readCourierRoute,
  readPublicEta,
  readPublicRoute,
  readRestaurantEta,
  restaurantEtaText,
  ROUTE_UNAVAILABLE_TEXT,
} from "./route-view";

describe("rutas por calles y ETA en la web (Fase 2)", () => {
  const available = {
    state: "AVAILABLE",
    leg: "DROPOFF",
    distanceMeters: 1830,
    durationSeconds: 412,
    etaMinutes: 7,
    geometry: [
      [-73.9131, 4.9651],
      [-73.9119, 4.9633],
    ],
  };

  it("domiciliario: dibuja solo la geometría de OSRM y muestra ETA y distancia", () => {
    const route = readCourierRoute(available);
    expect(route).toEqual({
      state: "AVAILABLE",
      leg: "DROPOFF",
      etaMinutes: 7,
      distanceMeters: 1830,
      path: [
        { lng: -73.9131, lat: 4.9651 },
        { lng: -73.9119, lat: 4.9633 },
      ],
    });
    expect(courierRouteText(route)).toBe(
      "Llegada estimada a la entrega: 7 min · 1,8 km por calles",
    );
  });

  it("sin ruta o con respuesta incompleta muestra Ruta no disponible (nunca línea recta)", () => {
    for (const payload of [
      { state: "UNAVAILABLE", leg: "DROPOFF", reason: "NO_ROUTE" },
      { ...available, geometry: [[-73.9, 4.9]] },
      { ...available, geometry: undefined },
      { ...available, etaMinutes: 0 },
      null,
    ]) {
      const route = readCourierRoute(payload);
      expect(route.state).toBe("UNAVAILABLE");
      expect(courierRouteText(route)).toBe(ROUTE_UNAVAILABLE_TEXT);
    }
  });

  it("restaurante: solo minutos, por tramo", () => {
    expect(
      restaurantEtaText(readRestaurantEta({ state: "AVAILABLE", leg: "PICKUP", etaMinutes: 4 })),
    ).toBe("El domiciliario llega al restaurante en unos 4 min");
    expect(restaurantEtaText(readRestaurantEta({ state: "UNAVAILABLE", leg: "PICKUP" }))).toBe(
      ROUTE_UNAVAILABLE_TEXT,
    );
  });

  it("público: minutos aproximados, nada antes de recoger", () => {
    expect(publicEtaText(readPublicEta({ state: "AVAILABLE", etaMinutesApprox: 10 }))).toBe(
      "Llegada aproximada: 10 min o menos",
    );
    expect(publicEtaText(readPublicEta({ state: "NOT_STARTED" }))).toBeNull();
    expect(publicEtaText(readPublicEta({ state: "UNAVAILABLE" }))).toBe(ROUTE_UNAVAILABLE_TEXT);
    expect(publicEtaText(readPublicEta({ state: "AVAILABLE", etaMinutesApprox: "10" }))).toBe(
      ROUTE_UNAVAILABLE_TEXT,
    );
  });

  it("distancias legibles", () => {
    expect(formatDistance(4)).toBe("10 m");
    expect(formatDistance(846)).toBe("850 m");
    expect(formatDistance(12_340)).toBe("12,3 km");
  });

  // Decisión del dueño (07/12/2026): el enlace público dibuja la ruta hasta la puerta.
  it("ruta pública: lee geometría y destino; datos inválidos quedan sin trazado", () => {
    const route = {
      geometry: [
        [-73.9131, 4.9651],
        [-73.9119, 4.9633],
      ],
      destination: [-73.9118, 4.9632],
    };
    expect(readPublicEta({ state: "AVAILABLE", etaMinutesApprox: 10, route })).toEqual({
      state: "AVAILABLE",
      minutes: 10,
      route: {
        path: [
          { lng: -73.9131, lat: 4.9651 },
          { lng: -73.9119, lat: 4.9633 },
        ],
        destination: { lng: -73.9118, lat: 4.9632 },
      },
    });
    expect(readPublicEta({ state: "AVAILABLE", etaMinutesApprox: 10 })).toEqual({
      state: "AVAILABLE",
      minutes: 10,
      route: null,
    });
    expect(readPublicRoute({ ...route, geometry: [[-73.9131, 4.9651]] })).toBeNull();
    expect(readPublicRoute({ ...route, destination: null })).toBeNull();
    expect(
      readPublicRoute({
        ...route,
        geometry: [
          [-73.9131, "x"],
          [-73.9, 4.9],
        ],
      }),
    ).toBeNull();
    expect(readPublicRoute({ ...route, destination: [500, 4.9] })).toBeNull();
  });
});

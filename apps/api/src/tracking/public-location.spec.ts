import { projectPublicLocation } from "./tracking.repository.js";

describe("ubicación pública aproximada de la orden 068", () => {
  const now = Date.parse("2026-12-03T19:30:00Z");
  const point = { latitude: 4.965578, longitude: -73.913241, pingAt: new Date(now - 20_000) };

  it.each(["ACCEPTED", "AT_PICKUP", "DELIVERED", "CANCELLED_ADMIN"])(
    "no devuelve ubicación en %s",
    (status) => {
      expect(projectPublicLocation(status, point, now)).toEqual({
        courierLocation: null,
        locationState: "NOT_STARTED",
      });
    },
  );
  it("redondea datos y solo proyecta las cinco claves públicas", () => {
    expect(projectPublicLocation("PICKED_UP", point, now)).toEqual({
      locationState: "LIVE",
      courierLocation: {
        state: "LIVE",
        latitude: 4.9656,
        longitude: -73.9132,
        ageSeconds: 20,
        recordedAt: "2026-12-03T19:29:40.000Z",
      },
    });
  });
  it("separa datos atrasados y datos no disponibles", () => {
    expect(projectPublicLocation("AT_DROPOFF", point, now + 101_000).locationState).toBe("STALE");
    expect(projectPublicLocation("PICKED_UP", point, now + 881_000).courierLocation).toBeNull();
    expect(projectPublicLocation("PICKED_UP", {}, now)).toEqual({
      locationState: "UNAVAILABLE",
      courierLocation: null,
    });
  });
});

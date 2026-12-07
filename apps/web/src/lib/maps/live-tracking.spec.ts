import { liveTrackingMessage, readLiveTracking } from "./live-tracking";

describe("mapa público con datos mínimos", () => {
  const location = { latitude: 4.97, longitude: -73.919, ageSeconds: 43 };

  it("ignora la ubicación antes de recoger o después de entregar", () => {
    for (const status of ["ACCEPTED", "DELIVERED"]) {
      expect(
        readLiveTracking({ status, locationState: "LIVE", courierLocation: location }),
      ).toEqual({
        status,
        state: "NOT_STARTED",
        point: null,
        ageSeconds: 0,
      });
    }
  });

  it("descarta todos los campos extra en la vista para el mapa", () => {
    const state = readLiveTracking({
      status: "PICKED_UP",
      locationState: "LIVE",
      courierId: "id-ficticio",
      dropoffAddress: "Dirección sintética",
      courierLocation: { ...location, phone: "teléfono ficticio" },
    });
    expect(state).toEqual({
      status: "PICKED_UP",
      state: "LIVE",
      point: { lat: 4.97, lng: -73.919 },
      ageSeconds: 43,
    });
    if (state) expect(liveTrackingMessage(state)).toContain("hace 43 s");
  });

  it("no renderiza coordenadas inválidas, revocadas ni vencidas", () => {
    expect(
      readLiveTracking({
        status: "PICKED_UP",
        locationState: "UNAVAILABLE",
        courierLocation: location,
      })?.point,
    ).toBeNull();
    expect(
      readLiveTracking({
        status: "PICKED_UP",
        locationState: "LIVE",
        courierLocation: { ...location, ageSeconds: 901 },
      })?.point,
    ).toBeNull();
    expect(
      readLiveTracking({
        status: "AT_DROPOFF",
        locationState: "STALE",
        courierLocation: { ...location, ageSeconds: 180 },
      })?.state,
    ).toBe("STALE");
  });
});

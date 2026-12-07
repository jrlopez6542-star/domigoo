import { OsrmClient, readOsrmConfig } from "./osrm.client.js";

// Integración real contra osrm-routed local (infra/osrm). Se omite si OSRM_URL no está definida.
const configured = (process.env["OSRM_URL"] ?? "").trim() !== "";
const maybe = configured ? describe : describe.skip;

maybe("OSRM real (datos OSM de Tocancipá)", () => {
  const client = new OsrmClient(readOsrmConfig(process.env));
  // Puntos públicos de vías del casco urbano; no son direcciones de clientes.
  const centro = [-73.913, 4.965] as const;
  const sur = [-73.905, 4.958] as const;

  it("calcula una ruta por calles con ETA plausible (moto)", async () => {
    const route = await client.route("car", centro, sur);
    expect(route).not.toBeNull();
    expect(route?.distanceMeters).toBeGreaterThan(800);
    expect(route?.distanceMeters).toBeLessThan(15_000);
    expect(route?.durationSeconds).toBeGreaterThan(60);
    expect(route?.geometry.length).toBeGreaterThan(5);
  });

  it("perfil bicicleta también responde", async () => {
    const route = await client.route("bicycle", centro, sur);
    expect(route).not.toBeNull();
  });

  it("un punto lejos de toda vía no produce ruta", async () => {
    // Zona de páramo sin vías mapeadas dentro de la región permitida: OSRM lo ubicaría a > 500 m.
    const route = await client.route("car", centro, [-74.25, 5.35]);
    expect(route).toBeNull();
  });
});

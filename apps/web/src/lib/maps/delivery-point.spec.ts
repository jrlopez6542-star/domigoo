import { nudgeDeliveryPoint, readDeliveryCoordinates } from "./delivery-point";
import { isInsideBounds, TOCANCIPA_CENTER } from "./tocancipa";

describe("coordenadas del punto de entrega", () => {
  it.each(["4.9701, -73.9180", "4,9701; -73,9180", "4.9701 -73.9180"])("interpreta %s", (input) => {
    expect(readDeliveryCoordinates(input)).toEqual(TOCANCIPA_CENTER);
  });

  it("distingue formato inválido y punto fuera de cobertura sin corregirlo por su cuenta", () => {
    expect(readDeliveryCoordinates("4.9701 -73.9180 texto extra")).toBeNull();
    const outside = readDeliveryCoordinates("4.1, -74.8");
    expect(outside && isInsideBounds(outside)).toBe(false);
  });

  it("mueve el pin hacia el norte sin cambiar su longitud", () => {
    const moved = nudgeDeliveryPoint(TOCANCIPA_CENTER, "ArrowUp");
    expect(moved?.lat).toBeGreaterThan(TOCANCIPA_CENTER.lat);
    expect(moved?.lng).toBe(TOCANCIPA_CENTER.lng);
  });
});

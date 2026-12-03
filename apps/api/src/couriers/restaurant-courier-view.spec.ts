import { restaurantCourierView } from "./restaurant-courier-view.js";

describe("ORDEN 063: proyección mínima del domiciliario", () => {
  it("muestra solo el primer nombre, inicial del apellido y vehículo", () => {
    expect(restaurantCourierView(" Ana María ", "ñáñez García", "BICYCLE")).toEqual({
      displayName: "Ana Ñ.",
      vehicleType: "BICYCLE",
    });
  });

  it("no revela más datos si falta nombre o no hay vehículo reconocido", () => {
    expect(restaurantCourierView(" ", "Pérez", "MOTORCYCLE")).toBeNull();
    expect(restaurantCourierView("Ana", "Pérez", "CAR")).toBeNull();
    expect(restaurantCourierView("Ana", "1234", "BICYCLE")?.displayName).toBe("Ana");
  });
});

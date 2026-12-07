import { isVehicleType, type VehicleType } from "../verification/rules.js";

export type RestaurantCourierView = { displayName: string; vehicleType: VehicleType };

export function restaurantCourierView(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  vehicleType: unknown,
): RestaurantCourierView | null {
  const name = firstName?.trim().split(/\s+/u)[0];
  if (!name || !isVehicleType(vehicleType)) return null;
  const initial = Array.from(lastName?.trim() ?? "")[0];
  return {
    displayName:
      initial && /\p{L}/u.test(initial) ? `${name} ${initial.toLocaleUpperCase("es-CO")}.` : name,
    vehicleType,
  };
}

/** Declaración para revisión; no clasifica jurídicamente ni habilita circulación o reparto. */
export const ELECTRIC_VEHICLE_CATEGORIES = [
  "ELECTRIC_BICYCLE",
  "ELECTRIC_KICKSCOOTER",
  "ELECTRIC_MOPED",
  "OTHER_ELECTRIC",
] as const;

export type ElectricVehicleCategory = (typeof ELECTRIC_VEHICLE_CATEGORIES)[number];

export function isElectricVehicleCategory(value: unknown): value is ElectricVehicleCategory {
  return ELECTRIC_VEHICLE_CATEGORIES.some((category) => category === value);
}

export const ELECTRIC_VEHICLE_REVIEW_REQUIRED = "ELECTRIC_VEHICLE_REVIEW_REQUIRED";

export function electricVehicleReview(declaredCategory: unknown): {
  code: typeof ELECTRIC_VEHICLE_REVIEW_REQUIRED;
  declaredCategory: ElectricVehicleCategory | null;
  regimeToReview:
    "PEDAL_ASSIST" | "PERSONAL_MICROMOBILITY" | "MOTOR_VEHICLE_OR_EXCEPTION" | "UNKNOWN";
} {
  return {
    code: ELECTRIC_VEHICLE_REVIEW_REQUIRED,
    declaredCategory: isElectricVehicleCategory(declaredCategory) ? declaredCategory : null,
    regimeToReview:
      declaredCategory === "ELECTRIC_BICYCLE"
        ? "PEDAL_ASSIST"
        : declaredCategory === "ELECTRIC_KICKSCOOTER"
          ? "PERSONAL_MICROMOBILITY"
          : declaredCategory === "ELECTRIC_MOPED"
            ? "MOTOR_VEHICLE_OR_EXCEPTION"
            : "UNKNOWN",
  };
}

/** SQL con alias estático v; no interpola valores provenientes de usuarios.
 * Una declaración o una revisión histórica de ORD-061 no habilita repartos eléctricos.
 * La habilitación por clase/unidad requiere una operación de verificación que aún no existe.
 */
export const COMMERCIAL_VEHICLE_SQL = "v.status = 'ACTIVE' AND v.type IN ('MOTORCYCLE', 'BICYCLE')";

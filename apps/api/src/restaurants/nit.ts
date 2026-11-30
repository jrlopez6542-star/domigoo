export const NIT_MIN_DIGITS = 5;
export const NIT_MAX_DIGITS = 20;

export const INVALID_NIT_MESSAGE =
  "El NIT no es válido. Debe contener entre 5 y 20 dígitos (puedes usar puntos, guiones o espacios).";

export class InvalidNitError extends Error {
  constructor() {
    super(INVALID_NIT_MESSAGE);
    this.name = "InvalidNitError";
  }
}

/**
 * Normaliza un NIT colombiano a su forma canónica de solo dígitos,
 * eliminando guiones, puntos y espacios, y conservando el dígito de verificación.
 * Devuelve null si el valor no es una cadena válida o tras limpiar queda vacío,
 * contiene caracteres no numéricos o excede los límites permitidos (5..20 dígitos).
 */
export function normalizeNit(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const digits = raw.replace(/[\s.-]+/g, "");
  if (digits.length < NIT_MIN_DIGITS || digits.length > NIT_MAX_DIGITS) {
    return null;
  }
  if (!/^[0-9]+$/.test(digits)) {
    return null;
  }
  return digits;
}

/**
 * Formatea un NIT normalizado solo para presentación (último dígito como verificación).
 * No altera el valor guardado en base de datos.
 */
export function formatNitForDisplay(normalizedNit: string): string {
  const digits = normalizeNit(normalizedNit);
  if (digits === null) {
    return normalizedNit;
  }
  return `${digits.slice(0, -1)}-${digits.slice(-1)}`;
}

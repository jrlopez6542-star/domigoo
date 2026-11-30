export const COLOMBIA_PUBLIC_PHONE_PATTERN = /^\+57\d{10}$/;

export const INVALID_PUBLIC_PHONE_MESSAGE =
  "El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos";

export const PUBLIC_DIRECTORY_DEFAULT_LIMIT = 20;
export const PUBLIC_DIRECTORY_MAX_LIMIT = 50;
export const PUBLIC_DIRECTORY_MAX_OFFSET = 100000;
export const PUBLIC_DIRECTORY_MAX_QUERY_LENGTH = 120;

export type ParsedPublicPhone = { ok: true; value: string | null } | { ok: false; message: string };

/**
 * Valida y normaliza el teléfono público de WhatsApp (E.164 Colombia).
 * - `null` o cadena vacía / solo espacios limpia el teléfono (`null`).
 * - Acepta espacios intermedios y los elimina antes de validar `^\+57\d{10}$`.
 */
export function parsePublicPhoneInput(body: unknown): ParsedPublicPhone {
  if (typeof body !== "object" || body === null || !("publicPhone" in body)) {
    return { ok: false, message: INVALID_PUBLIC_PHONE_MESSAGE };
  }
  const raw = body.publicPhone;
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, message: INVALID_PUBLIC_PHONE_MESSAGE };
  }
  const compact = raw.replace(/\s+/g, "");
  if (compact === "") {
    return { ok: true, value: null };
  }
  if (!COLOMBIA_PUBLIC_PHONE_PATTERN.test(compact)) {
    return { ok: false, message: INVALID_PUBLIC_PHONE_MESSAGE };
  }
  return { ok: true, value: compact };
}

/**
 * Escapa `\`, `%` y `_` para usar en `ILIKE $N ESCAPE '\'`.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function parsePublicDirectoryQuery(input: {
  q?: unknown;
  limit?: unknown;
  offset?: unknown;
}): { q: string | null; limit: number; offset: number } {
  let q: string | null = null;
  if (typeof input.q === "string") {
    const trimmed = input.q.trim();
    if (trimmed !== "") {
      q = trimmed.slice(0, PUBLIC_DIRECTORY_MAX_QUERY_LENGTH);
    }
  }

  const parsedLimit = parseOptionalNonNegativeInt(input.limit);
  const limit =
    parsedLimit === null || parsedLimit < 1
      ? PUBLIC_DIRECTORY_DEFAULT_LIMIT
      : Math.min(parsedLimit, PUBLIC_DIRECTORY_MAX_LIMIT);

  const parsedOffset = parseOptionalNonNegativeInt(input.offset);
  const offset = parsedOffset === null ? 0 : Math.min(parsedOffset, PUBLIC_DIRECTORY_MAX_OFFSET);

  return { q, limit, offset };
}

function parseOptionalNonNegativeInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

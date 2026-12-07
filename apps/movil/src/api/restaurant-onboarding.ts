import type { FetchLike } from "./client";
import { INTERNATIONAL_TRANSMISSION_CONSENT_LABEL } from "./client";

/**
 * Registro nativo de restaurante (Fase 2, decisión 7). Usa exactamente los endpoints del registro web:
 * GET /v1/legal-documents/current, POST /v1/auth/register (role RESTAURANT), POST /v1/restaurants,
 * PUT /v1/branches/:id/hours y POST /v1/restaurants/:id/submit.
 */
export { INTERNATIONAL_TRANSMISSION_CONSENT_LABEL };

/** Mismos límites que la web (apps/web/src/lib/maps/tocancipa.ts); la API vuelve a validar. */
export const TOCANCIPA_BOUNDS = { minLng: -73.994, minLat: 4.912, maxLng: -73.871, maxLat: 5.036 };

export type LegalDoc = { id: string; kind: string; version: string };
export type RestaurantDocuments = Partial<
  Record<"TERMS" | "TERMS_RESTAURANT" | "DATA_PROCESSING_AUTH" | "PRIVACY_NOTICE", string>
>;
export type Consents = {
  termsAccepted: boolean;
  privacyAccepted: boolean;
  internationalTransmissionAccepted: boolean;
};
export type SiteInput = {
  legalName: string;
  tradeName: string;
  nit: string;
  email: string;
  phoneE164: string;
  establishmentName: string;
  branchName: string;
  addressLine: string;
  longitude: number | null;
  latitude: number | null;
};
export type HoursInput = { weekdays: number[]; opens: string; closes: string };

export class OnboardingError extends Error {
  readonly kind:
    | "legal-unavailable"
    | "legal-outdated"
    | "consents"
    | "invalid"
    | "invalid-nit"
    | "outside-area"
    | "conflict"
    | "access"
    | "unavailable";
  constructor(kind: OnboardingError["kind"], message?: string) {
    super(message ?? kind);
    this.kind = kind;
  }
}

export const ONBOARDING_MESSAGES: Readonly<Record<OnboardingError["kind"], string>> = {
  "legal-unavailable":
    "No hay documentos legales vigentes para registrar restaurantes. Intenta más tarde.",
  "legal-outdated": "Los documentos legales cambiaron. Revísalos y vuelve a aceptarlos.",
  consents:
    "Debes aceptar los Términos para Restaurantes, la Autorización de Tratamiento de Datos y la transmisión internacional.",
  invalid: "Revisa los datos marcados: faltan campos o tienen un formato no válido.",
  "invalid-nit": "El NIT no es válido. Escríbelo con o sin dígito de verificación.",
  "outside-area": "La sucursal debe estar en Tocancipá. Toma la ubicación estando en el local.",
  conflict: "Ya existe una cuenta o un restaurante con esos datos. Inicia sesión.",
  access: "Tu sesión ya no es válida. Inicia sesión de nuevo.",
  unavailable: "No pudimos conectar con DOMIGOO. Revisa tu conexión e inténtalo otra vez.",
};

function pick(docs: readonly LegalDoc[], kind: string): LegalDoc | undefined {
  return docs.find((doc) => doc.kind === kind && doc.id !== "" && doc.version !== "");
}

/** Igual que la web: términos de restaurante (o generales) + autorización (o aviso de privacidad). */
export function restaurantRegistrationDocuments(docs: readonly LegalDoc[]): RestaurantDocuments {
  const terms = pick(docs, "TERMS_RESTAURANT") ?? pick(docs, "TERMS");
  const privacy = pick(docs, "DATA_PROCESSING_AUTH") ?? pick(docs, "PRIVACY_NOTICE");
  if (!terms || !privacy) throw new OnboardingError("legal-unavailable");
  return {
    [terms.kind as "TERMS" | "TERMS_RESTAURANT"]: terms.id,
    [privacy.kind as "DATA_PROCESSING_AUTH" | "PRIVACY_NOTICE"]: privacy.id,
  };
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const PHONE = /^\+57[0-9]{10}$/;

export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, "");
  const full = /^3[0-9]{9}$/.test(digits) ? `+57${digits}` : digits;
  return PHONE.test(full) ? full : null;
}

export function buildRestaurantRegisterPayload(input: {
  identifier: string;
  password: string;
  consents: Consents;
  documents: RestaurantDocuments;
}) {
  const { termsAccepted, privacyAccepted, internationalTransmissionAccepted } = input.consents;
  if (!termsAccepted || !privacyAccepted || !internationalTransmissionAccepted) {
    throw new OnboardingError("consents");
  }
  const identifier = input.identifier.trim();
  const phone = normalizePhone(identifier);
  if (
    (!EMAIL.test(identifier) && phone === null) ||
    input.password.length < 12 ||
    input.password.length > 72
  ) {
    throw new OnboardingError("invalid");
  }
  return {
    ...(EMAIL.test(identifier) ? { email: identifier.toLowerCase() } : { phoneE164: phone }),
    password: input.password,
    client: "MOBILE" as const,
    role: "RESTAURANT" as const,
    consents: {
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
      marketingAccepted: false as const,
      documents: input.documents,
    },
  };
}

export function insideTocancipa(longitude: number, latitude: number): boolean {
  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= TOCANCIPA_BOUNDS.minLng &&
    longitude <= TOCANCIPA_BOUNDS.maxLng &&
    latitude >= TOCANCIPA_BOUNDS.minLat &&
    latitude <= TOCANCIPA_BOUNDS.maxLat
  );
}

/** Devuelve la lista de campos con problema (vacía si todo está bien). */
export function siteProblems(input: SiteInput): Array<keyof SiteInput | "location"> {
  const problems: Array<keyof SiteInput | "location"> = [];
  for (const key of [
    "legalName",
    "tradeName",
    "establishmentName",
    "branchName",
    "addressLine",
  ] as const) {
    const value = input[key].trim();
    if (value.length < 2 || value.length > 160) problems.push(key);
  }
  if (!/^[0-9]{6,10}(-?[0-9])?$/.test(input.nit.replace(/[.\s]/g, ""))) problems.push("nit");
  if (!EMAIL.test(input.email.trim())) problems.push("email");
  if (normalizePhone(input.phoneE164) === null) problems.push("phoneE164");
  if (input.longitude === null || input.latitude === null) problems.push("location");
  else if (!insideTocancipa(input.longitude, input.latitude)) problems.push("location");
  return problems;
}

const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

export function buildHoursSlots(input: HoursInput) {
  const opens = TIME.exec(input.opens.trim());
  const closes = TIME.exec(input.closes.trim());
  const days = [...new Set(input.weekdays)].filter(
    // ISO 8601, como la API y el portal web: 1 = lunes … 7 = domingo.
    (day) => Number.isInteger(day) && day >= 1 && day <= 7,
  );
  if (!opens || !closes || days.length === 0) throw new OnboardingError("invalid");
  const opensMinute = Number(opens[1]) * 60 + Number(opens[2]);
  const closesMinute = Number(closes[1]) * 60 + Number(closes[2]);
  if (closesMinute <= opensMinute) throw new OnboardingError("invalid");
  return days.sort((a, b) => a - b).map((weekday) => ({ weekday, opensMinute, closesMinute }));
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export class RestaurantOnboardingClient {
  constructor(
    private readonly apiOrigin: string,
    private readonly fetchImpl: FetchLike = (input, init) => {
      const options: RequestInit & { formData?: unknown } = { ...(init ?? {}) };
      delete options.formData;
      return fetch(input, { ...options, redirect: "error" });
    },
    private readonly options: Readonly<{ allowPrivateLab?: boolean }> = {},
  ) {}

  private async call(
    path: string,
    method: "GET" | "POST" | "PUT",
    token: string | null,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }> {
    const https = /^https:\/\/(?:\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[0-9]+)?$/i.test(this.apiOrigin);
    const lab =
      this.options.allowPrivateLab === true && this.apiOrigin === "http://127.0.0.1:18101";
    if (!https && !lab) throw new OnboardingError("unavailable");
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 12_000);
    try {
      const response = await this.fetchImpl(this.apiOrigin + path, {
        method,
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(token === null ? {} : { authorization: "Bearer " + token }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
      });
      const parsed: unknown = await response.json().catch(() => null);
      return { status: response.status, body: parsed };
    } catch (error) {
      if (error instanceof OnboardingError) throw error;
      throw new OnboardingError("unavailable");
    } finally {
      clearTimeout(timer);
    }
  }

  async currentDocuments(): Promise<LegalDoc[]> {
    const { status, body } = await this.call("/v1/legal-documents/current", "GET", null);
    const rows = record(body)?.["documents"];
    if (status !== 200 || !Array.isArray(rows)) throw new OnboardingError("legal-unavailable");
    return rows.flatMap((row: unknown) => {
      const doc = record(row);
      return typeof doc?.["id"] === "string" &&
        typeof doc["kind"] === "string" &&
        typeof doc["version"] === "string"
        ? [{ id: doc["id"], kind: doc["kind"], version: doc["version"] }]
        : [];
    });
  }

  async register(payload: ReturnType<typeof buildRestaurantRegisterPayload>): Promise<string> {
    const { status, body } = await this.call("/v1/auth/register", "POST", null, payload);
    const token = record(body)?.["token"];
    if (status === 201 && typeof token === "string" && token.length > 0) return token;
    if (status === 409) throw new OnboardingError("conflict");
    if (status === 422) {
      const data = record(body);
      throw new OnboardingError(
        Array.isArray(data?.["currentDocuments"]) ||
          typeof data?.["currentLegalDocumentId"] === "string"
          ? "legal-outdated"
          : "invalid",
      );
    }
    throw new OnboardingError(status === 400 ? "invalid" : "unavailable");
  }

  async createSite(
    token: string,
    input: SiteInput,
  ): Promise<{ restaurantId: string; branchId: string }> {
    if (siteProblems(input).length > 0) throw new OnboardingError("invalid");
    const { status, body } = await this.call("/v1/restaurants", "POST", token, {
      legalName: input.legalName.trim(),
      tradeName: input.tradeName.trim(),
      nit: input.nit.replace(/[.\s]/g, ""),
      email: input.email.trim().toLowerCase(),
      phoneE164: normalizePhone(input.phoneE164),
      establishmentName: input.establishmentName.trim(),
      branchName: input.branchName.trim(),
      addressLine: input.addressLine.trim(),
      longitude: input.longitude,
      latitude: input.latitude,
    });
    const data = record(body);
    if (
      status === 201 &&
      typeof data?.["id"] === "string" &&
      typeof data["branchId"] === "string"
    ) {
      if (!UUID.test(data["id"]) || !UUID.test(data["branchId"]))
        throw new OnboardingError("unavailable");
      return { restaurantId: data["id"], branchId: data["branchId"] };
    }
    if (status === 401 || status === 403) throw new OnboardingError("access");
    if (status === 409) throw new OnboardingError("conflict");
    if (status === 422) {
      const code = data?.["code"];
      throw new OnboardingError(typeof code === "string" ? "outside-area" : "invalid-nit");
    }
    throw new OnboardingError(status === 404 ? "invalid" : "unavailable");
  }

  async saveHours(token: string, branchId: string, input: HoursInput): Promise<void> {
    const slots = buildHoursSlots(input);
    const { status } = await this.call(
      `/v1/branches/${encodeURIComponent(branchId)}/hours`,
      "PUT",
      token,
      { slots },
    );
    if (status === 200) return;
    if (status === 401 || status === 403) throw new OnboardingError("access");
    throw new OnboardingError(status === 422 || status === 404 ? "invalid" : "unavailable");
  }

  /** Activa la sucursal (punto + horario listos), como hacen el portal web y el smoke. */
  async activateBranch(token: string, branchId: string): Promise<void> {
    const { status } = await this.call(
      `/v1/branches/${encodeURIComponent(branchId)}/activate`,
      "POST",
      token,
      {},
    );
    if (status === 200 || status === 201) return;
    if (status === 401 || status === 403) throw new OnboardingError("access");
    throw new OnboardingError(status === 422 || status === 404 ? "invalid" : "unavailable");
  }

  async submit(token: string, restaurantId: string): Promise<void> {
    const { status, body } = await this.call(
      `/v1/restaurants/${encodeURIComponent(restaurantId)}/submit`,
      "POST",
      token,
      {},
    );
    if (status === 201 && record(body)?.["status"] === "PENDING_REVIEW") return;
    if (status === 401 || status === 403) throw new OnboardingError("access");
    throw new OnboardingError(status === 404 ? "invalid" : "unavailable");
  }

  /** Para retomar un registro: primer restaurante propio en borrador, si existe. */
  async pendingDraft(token: string): Promise<{ restaurantId: string; branchId: string } | null> {
    const { status, body } = await this.call("/v1/branches/mine", "GET", token);
    if (status === 401) throw new OnboardingError("access");
    if (status === 403) return null;
    const rows = record(body)?.["branches"];
    if (status !== 200 || !Array.isArray(rows)) throw new OnboardingError("unavailable");
    for (const row of rows) {
      const branch = record(row);
      if (
        branch?.["restaurantStatus"] === "DRAFT" &&
        branch["membershipRole"] === "OWNER" &&
        typeof branch["restaurantId"] === "string" &&
        typeof branch["id"] === "string"
      ) {
        return { restaurantId: branch["restaurantId"], branchId: branch["id"] };
      }
    }
    return null;
  }
}

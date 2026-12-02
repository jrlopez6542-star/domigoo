export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export type CourierOfferView = {
  id: string;
  orderId: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED" | "EXPIRED";
  deliveryFeeCop: number;
  pickupAddress: string;
  dropoffAddress: string;
  customerPhone?: string;
};

export type CourierOrderState = {
  id: string;
  status: "ACCEPTED" | "ARRIVING_PICKUP" | "AT_PICKUP" | "PICKED_UP" | "AT_DROPOFF" | "DELIVERED";
  customerPhone?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
};

export type CurrentLegalDocument = {
  id: string;
  kind: string;
  version: string;
  contentHash?: string;
};

export type RegistrationLegalDocuments = {
  TERMS?: string;
  PRIVACY_NOTICE?: string;
  DOCUMENT_PROCESSING?: string;
};

export const MOBILE_WEB_BASE_URL = (
  process.env["EXPO_PUBLIC_WEB_URL"] ?? "https://domigoo-web.vercel.app"
).replace(/\/+$/, "");

export type LegalDocumentLinkKey =
  "terms" | "privacyAuthorization" | "privacyPolicy" | "courierTerms";

export const MOBILE_LEGAL_DOCUMENT_PATHS: Readonly<Record<LegalDocumentLinkKey, string>> = {
  terms: "/legal/terminos",
  privacyAuthorization: "/legal/autorizacion",
  privacyPolicy: "/privacidad",
  courierTerms: "/legal/domiciliarios",
};

export function buildLegalDocumentUrl(
  key: LegalDocumentLinkKey,
  webBaseUrl: string = MOBILE_WEB_BASE_URL,
): string {
  return `${webBaseUrl.replace(/\/+$/, "")}${MOBILE_LEGAL_DOCUMENT_PATHS[key]}`;
}

export async function openLegalDocument(
  key: LegalDocumentLinkKey,
  openUrl: (url: string) => Promise<unknown>,
  webBaseUrl: string = MOBILE_WEB_BASE_URL,
): Promise<string> {
  const url = buildLegalDocumentUrl(key, webBaseUrl);
  await openUrl(url);
  return url;
}

/**
 * ORDEN 044 / ORDEN 051: misma finalidad y texto de transmisión internacional que usa la web
 * (apps/web/src/lib/legal-consents.ts). Casilla separada, sin marcar por defecto y obligatoria.
 */
export const INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE = "INTERNATIONAL_TRANSMISSION" as const;

export const INTERNATIONAL_TRANSMISSION_CONSENT_LABEL =
  "Autorizo por separado la transmisión internacional de mis datos personales: DOMIGOO los aloja en servidores de proveedores ubicados en Estados Unidos.";

export const INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL =
  "Detalle en la Autorización de Tratamiento. (Obligatorio)";

export const MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE =
  "Debes aceptar los Términos y Condiciones, la Autorización de Tratamiento de Datos Personales y la transmisión internacional de tus datos.";

export const MOBILE_REGISTRATION_SENSITIVE_REQUIRED_MESSAGE =
  "Para registrarte como domiciliario debes autorizar el tratamiento de tus documentos de verificación.";

export const MOBILE_REGISTRATION_DOCS_LOAD_ERROR =
  "No pudimos cargar las versiones vigentes de los documentos legales. Intenta de nuevo.";

export const MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE =
  "Verifica los documentos legales y los datos ingresados e inténtalo de nuevo.";

export const MOBILE_REGISTRATION_OUTDATED_MESSAGE =
  "Los documentos legales se actualizaron. Revisa la versión vigente y vuelve a aceptarlos.";

export const MOBILE_GEO_CONSENT_OUTDATED_MESSAGE =
  "El Consentimiento de geolocalización se actualizó. Revisa la versión vigente y vuelve a confirmarlo.";

export const MOBILE_GEO_CONSENT_UNAVAILABLE_MESSAGE =
  "El documento de autorización ya no está disponible. Recarga e inténtalo de nuevo.";

export const MOBILE_GEO_ALREADY_REVOKED_MESSAGE = "Esta autorización ya estaba revocada.";

export const MOBILE_SESSION_EXPIRED_MESSAGE =
  "Tu sesión no es válida o expiró. Inicia sesión nuevamente.";

const FORBIDDEN_TECHNICAL_PATTERN =
  /\b(Not Found|Unauthorized|Forbidden|Bad Request|Unprocessable Entity|Internal Server Error|Error\s+[45]\d{2}|currentLegalDocumentId|internationalTransmissionAccepted|INTERNATIONAL_TRANSMISSION|MARKETING_CONSENT|TERMS|PRIVACY_NOTICE|DOCUMENT_PROCESSING|GEOLOCATION_CONSENT|TERMS_ACCEPTANCE|DOCUMENT_STORAGE|ORDER_CONTACT)\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const FORBIDDEN_PII_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+|\+\d[\d\s-]{6,}\d|\b\d{10,}\b/;

export type CourierRegistrationConsents = {
  termsAccepted: boolean;
  privacyAccepted: boolean;
  /** ORDEN 044 / 051: casilla separada y obligatoria de transmisión internacional (EE. UU.). */
  internationalTransmissionAccepted: boolean;
  sensitiveDataAccepted: boolean;
  marketingAccepted?: boolean;
  version?: string;
  documents?: RegistrationLegalDocuments;
};

export type CourierRegisterInput = {
  identifier: string;
  password: string;
  consents: CourierRegistrationConsents;
};

export type CourierRegistrationFormState = {
  identifier: string;
  password: string;
  termsAccepted: boolean;
  privacyAccepted: boolean;
  internationalTransmissionAccepted: boolean;
  sensitiveDataAccepted: boolean;
  hasRequiredDocuments: boolean;
  loadingDocuments: boolean;
  submitting?: boolean;
};

export class CourierApiError extends Error {
  readonly status: number;
  readonly body?: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "CourierApiError";
    this.status = status;
    if (body !== undefined) {
      this.body = body;
    }
  }
}

export class OutdatedLegalDocumentsError extends CourierApiError {
  readonly currentDocuments: CurrentLegalDocument[];

  constructor(message: string, currentDocuments: CurrentLegalDocument[], body?: unknown) {
    super(message, 422, body);
    this.name = "OutdatedLegalDocumentsError";
    this.currentDocuments = currentDocuments;
  }
}

export function buildCourierRegistrationDocuments(
  documents: ReadonlyArray<CurrentLegalDocument>,
): RegistrationLegalDocuments | null {
  const terms = documents.find((d) => d.kind === "TERMS" && Boolean(d.id));
  const privacy = documents.find((d) => d.kind === "PRIVACY_NOTICE" && Boolean(d.id));
  const sensitive = documents.find((d) => d.kind === "DOCUMENT_PROCESSING" && Boolean(d.id));
  if (!terms || !privacy || !sensitive) {
    return null;
  }
  return {
    TERMS: terms.id,
    PRIVACY_NOTICE: privacy.id,
    DOCUMENT_PROCESSING: sensitive.id,
  };
}

export function canSubmitCourierRegistration(state: CourierRegistrationFormState): boolean {
  return (
    state.identifier.trim().length > 0 &&
    state.password.length > 0 &&
    state.termsAccepted &&
    state.privacyAccepted &&
    state.internationalTransmissionAccepted &&
    state.sensitiveDataAccepted &&
    state.hasRequiredDocuments &&
    !state.loadingDocuments &&
    state.submitting !== true
  );
}

export function validateCourierRegistrationForm(
  state: CourierRegistrationFormState,
): { ok: true } | { ok: false; message: string } {
  if (state.loadingDocuments || !state.hasRequiredDocuments) {
    return { ok: false, message: MOBILE_REGISTRATION_DOCS_LOAD_ERROR };
  }
  if (state.identifier.trim().length === 0 || state.password.length === 0) {
    return { ok: false, message: "Ingresa tu correo o teléfono y una contraseña." };
  }
  if (!state.termsAccepted || !state.privacyAccepted || !state.internationalTransmissionAccepted) {
    return { ok: false, message: MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE };
  }
  if (!state.sensitiveDataAccepted) {
    return { ok: false, message: MOBILE_REGISTRATION_SENSITIVE_REQUIRED_MESSAGE };
  }
  return { ok: true };
}

export function buildCourierRegisterPayload(input: CourierRegisterInput): {
  email?: string;
  phoneE164?: string;
  password: string;
  client: "MOBILE";
  role: "COURIER";
  consents: CourierRegistrationConsents;
} {
  const trimmed = input.identifier.trim();
  const base = trimmed.includes("@")
    ? { email: trimmed, password: input.password, client: "MOBILE" as const }
    : { phoneE164: trimmed, password: input.password, client: "MOBILE" as const };

  return {
    ...base,
    role: "COURIER",
    consents: {
      termsAccepted: input.consents.termsAccepted,
      privacyAccepted: input.consents.privacyAccepted,
      internationalTransmissionAccepted: input.consents.internationalTransmissionAccepted,
      sensitiveDataAccepted: input.consents.sensitiveDataAccepted,
      ...(input.consents.marketingAccepted !== undefined
        ? { marketingAccepted: input.consents.marketingAccepted }
        : {}),
      ...(input.consents.version !== undefined ? { version: input.consents.version } : {}),
      ...(input.consents.documents !== undefined ? { documents: input.consents.documents } : {}),
    },
  };
}

export function sanitizeMobileMessage(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    FORBIDDEN_TECHNICAL_PATTERN.test(trimmed) ||
    FORBIDDEN_PII_PATTERN.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

function isOutdatedLegalError(err: unknown): err is CourierApiError {
  if (!(err instanceof CourierApiError) || err.status !== 422) {
    return false;
  }
  if (typeof err.body === "object" && err.body !== null) {
    const body = err.body as Record<string, unknown>;
    if (
      Array.isArray(body["currentDocuments"]) ||
      typeof body["currentLegalDocumentId"] === "string"
    ) {
      return true;
    }
  }
  return err.message.toLowerCase().includes("desactualizada");
}

function extractCurrentDocuments(body: unknown): CurrentLegalDocument[] {
  if (typeof body !== "object" || body === null) {
    return [];
  }
  const raw = (body as Record<string, unknown>)["currentDocuments"];
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: CurrentLegalDocument[] = [];
  for (const item of raw) {
    if (
      typeof item === "object" &&
      item !== null &&
      typeof (item as Record<string, unknown>)["id"] === "string" &&
      typeof (item as Record<string, unknown>)["kind"] === "string" &&
      typeof (item as Record<string, unknown>)["version"] === "string"
    ) {
      result.push({
        id: String((item as Record<string, unknown>)["id"]),
        kind: String((item as Record<string, unknown>)["kind"]),
        version: String((item as Record<string, unknown>)["version"]),
      });
    }
  }
  return result;
}

export class CourierApiClient {
  private token: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
  ) {}

  setToken(token: string | null): void {
    this.token = token;
  }

  private async request<T>(
    path: string,
    method: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...extraHeaders,
    };
    if (this.token !== null) {
      headers["authorization"] = `Bearer ${this.token}`;
    }
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        typeof data === "object" &&
        data !== null &&
        "message" in data &&
        typeof data.message === "string"
          ? (data as { message: string }).message
          : `Error ${String(res.status)}`;
      throw new CourierApiError(msg, res.status, data);
    }
    return data as T;
  }

  async getCurrentLegalDocuments(): Promise<CurrentLegalDocument[]> {
    const docs = await this.request<{
      documents?: CurrentLegalDocument[];
    }>("/v1/legal-documents/current", "GET");
    return Array.isArray(docs.documents) ? docs.documents : [];
  }

  async login(identifier: string, password: string): Promise<{ token: string }> {
    const trimmed = identifier.trim();
    const payload = trimmed.includes("@")
      ? { email: trimmed, password, client: "MOBILE" }
      : { phoneE164: trimmed, password, client: "MOBILE" };
    const res = await this.request<{ token: string }>("/v1/auth/login", "POST", payload);
    this.token = res.token;
    return res;
  }

  async registerCourier(input: CourierRegisterInput): Promise<{ token: string }> {
    if (
      !input.consents.termsAccepted ||
      !input.consents.privacyAccepted ||
      !input.consents.internationalTransmissionAccepted
    ) {
      throw new CourierApiError(MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE, 422);
    }
    if (!input.consents.sensitiveDataAccepted) {
      throw new CourierApiError(MOBILE_REGISTRATION_SENSITIVE_REQUIRED_MESSAGE, 422);
    }
    const payload = buildCourierRegisterPayload(input);
    try {
      const res = await this.request<{ token: string }>("/v1/auth/register", "POST", payload);
      this.token = res.token;
      return res;
    } catch (err) {
      if (isOutdatedLegalError(err)) {
        const refreshed = await this.getCurrentLegalDocuments().catch(() =>
          extractCurrentDocuments(err.body),
        );
        throw new OutdatedLegalDocumentsError(
          MOBILE_REGISTRATION_OUTDATED_MESSAGE,
          refreshed.length > 0 ? refreshed : extractCurrentDocuments(err.body),
          err.body,
        );
      }
      if (err instanceof CourierApiError) {
        const fallback =
          err.status === 422
            ? MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE
            : "No fue posible crear tu cuenta. Verifica tus datos e inténtalo de nuevo.";
        throw new CourierApiError(
          sanitizeMobileMessage(err.message, fallback),
          err.status,
          err.body,
        );
      }
      throw err;
    }
  }

  async grantGeolocationConsent(legalDocumentId?: string): Promise<{ consentId: string }> {
    let docId = legalDocumentId;
    if (docId === undefined) {
      const docs = await this.getCurrentLegalDocuments();
      const geoDoc = docs.find((d) => d.kind === "GEOLOCATION_CONSENT");
      if (!geoDoc) {
        throw new CourierApiError(MOBILE_GEO_CONSENT_UNAVAILABLE_MESSAGE, 404);
      }
      docId = geoDoc.id;
    }
    try {
      const consent = await this.request<{ id: string }>("/v1/consents", "POST", {
        legalDocumentId: docId,
        purpose: "GEOLOCATION",
        channel: "MOBILE",
      });
      return { consentId: consent.id };
    } catch (err) {
      if (isOutdatedLegalError(err)) {
        const refreshed = await this.getCurrentLegalDocuments().catch(() => []);
        throw new OutdatedLegalDocumentsError(
          MOBILE_GEO_CONSENT_OUTDATED_MESSAGE,
          refreshed,
          err.body,
        );
      }
      if (err instanceof CourierApiError) {
        if (err.status === 401) {
          throw new CourierApiError(
            sanitizeMobileMessage(err.message, MOBILE_SESSION_EXPIRED_MESSAGE),
            401,
            err.body,
          );
        }
        if (err.status === 404 || err.status === 422) {
          throw new CourierApiError(MOBILE_GEO_CONSENT_UNAVAILABLE_MESSAGE, err.status, err.body);
        }
        throw new CourierApiError(
          sanitizeMobileMessage(
            err.message,
            "No se pudo registrar el Consentimiento de geolocalización. Inténtalo de nuevo.",
          ),
          err.status,
          err.body,
        );
      }
      throw err;
    }
  }

  async revokeGeolocationConsent(consentId: string): Promise<{ revoked: true }> {
    try {
      return await this.request<{ revoked: true }>(
        `/v1/consents/${encodeURIComponent(consentId)}/revoke`,
        "POST",
        {},
      );
    } catch (err) {
      if (err instanceof CourierApiError) {
        if (err.status === 404) {
          throw new CourierApiError(MOBILE_GEO_ALREADY_REVOKED_MESSAGE, 404, err.body);
        }
        if (err.status === 401) {
          throw new CourierApiError(
            sanitizeMobileMessage(err.message, MOBILE_SESSION_EXPIRED_MESSAGE),
            401,
            err.body,
          );
        }
        throw new CourierApiError(
          sanitizeMobileMessage(err.message, "No se pudo revocar la ubicación."),
          err.status,
          err.body,
        );
      }
      throw err;
    }
  }

  async createProfile(input: {
    firstName: string;
    lastName: string;
    documentType: string;
    documentNumber: string;
  }): Promise<{ id: string }> {
    return this.request<{ id: string }>("/v1/couriers", "POST", input);
  }

  async setAvailability(state: "AVAILABLE" | "OFFLINE"): Promise<{ state: string }> {
    return this.request<{ state: string }>("/v1/couriers/me/availability", "POST", { state });
  }

  async sendLocation(input: {
    hasGeolocationConsent: boolean;
    longitude: number;
    latitude: number;
    accuracyM?: number;
  }): Promise<{ recorded: boolean }> {
    if (!input.hasGeolocationConsent) {
      throw new Error("Se requiere consentimiento de geolocalización antes de enviar la posición.");
    }
    await this.request("/v1/couriers/me/location", "POST", {
      longitude: input.longitude,
      latitude: input.latitude,
      ...(input.accuracyM !== undefined ? { accuracyM: Math.round(input.accuracyM) } : {}),
    });
    return { recorded: true };
  }

  async acceptOffer(offerId: string, idempotencyKey: string): Promise<{ status: string }> {
    return this.request<{ status: string }>(
      `/v1/offers/${encodeURIComponent(offerId)}/accept`,
      "POST",
      {},
      { "idempotency-key": idempotencyKey },
    );
  }

  async declineOffer(offerId: string): Promise<{ status: string }> {
    return this.request<{ status: string }>(
      `/v1/offers/${encodeURIComponent(offerId)}/decline`,
      "POST",
      {},
    );
  }

  async advanceStep(
    orderId: string,
    action: "arrive-pickup" | "at-pickup" | "at-dropoff",
  ): Promise<{ status: string }> {
    return this.request<{ status: string }>(
      `/v1/orders/${encodeURIComponent(orderId)}/${action}`,
      "POST",
      {},
    );
  }

  async submitPickupPin(orderId: string, pin: string): Promise<{ status: string }> {
    return this.request<{ status: string }>(
      `/v1/orders/${encodeURIComponent(orderId)}/pickup-pin`,
      "POST",
      { pin },
    );
  }

  async submitDeliveryPin(orderId: string, pin: string): Promise<{ status: string }> {
    return this.request<{ status: string }>(
      `/v1/orders/${encodeURIComponent(orderId)}/delivery-pin`,
      "POST",
      {
        pin,
      },
    );
  }
}

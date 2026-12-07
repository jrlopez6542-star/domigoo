import { resolveWebBaseUrl } from "../config/endpoints";
import type { DocumentType, UploadFile, VehicleInput, VehicleType } from "../state/verification";

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    formData?: FormData;
    signal?: AbortSignal;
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
  mode?: "OPEN" | "DIRECT";
  expiresAt?: string;
};

export type CourierOrderState = {
  id: string;
  status: "ACCEPTED" | "ARRIVING_PICKUP" | "AT_PICKUP" | "PICKED_UP" | "AT_DROPOFF" | "DELIVERED";
  customerPhone?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  restaurantName?: string;
  restaurantPhone?: string;
  pickupLatitude?: number;
  pickupLongitude?: number;
  dropoffLatitude?: number;
  dropoffLongitude?: number;
};

export type AvailableCourierOffer = CourierOfferView & { expiresAt: string };
export type CourierProfile = {
  id: string;
  status: string;
  firstName: string;
  lastName: string;
};

export type CurrentLegalDocument = {
  id: string;
  kind: string;
  version: string;
  contentHash?: string;
};

export type PublishedLegalDocument = CurrentLegalDocument & {
  contentHash: string;
  content: string;
  effectiveFrom: string;
};

export type LegalAcceptanceRequirement = {
  role: string;
  purpose: string;
  kind: string;
  current: Omit<PublishedLegalDocument, "content"> | null;
  accepted: boolean;
};

const MOBILE_PUBLIC_LEGAL_KINDS = [
  "TERMS",
  "TERMS_COURIER",
  "PRIVACY_NOTICE",
  "PRIVACY_POLICY",
  "DATA_PROCESSING_AUTH",
  "DOCUMENT_PROCESSING",
  "GEOLOCATION_CONSENT",
] as const;

export type MobilePublicLegalKind = (typeof MOBILE_PUBLIC_LEGAL_KINDS)[number];

export type RegistrationLegalDocuments = {
  TERMS_COURIER?: string;
  DATA_PROCESSING_AUTH?: string;
  TERMS?: string;
  PRIVACY_NOTICE?: string;
  DOCUMENT_PROCESSING?: string;
};

export const MOBILE_WEB_BASE_URL =
  resolveWebBaseUrl({
    env: process.env.EXPO_PUBLIC_WEB_URL,
    isDev: typeof __DEV__ === "boolean" ? __DEV__ : process.env["NODE_ENV"] === "test",
  }) ?? "";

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
  if (!webBaseUrl) throw new Error("La web de DOMIGOO no está configurada.");
  await openUrl(url);
  return url;
}

/**
 * ORDEN 044 / ORDEN 051: misma finalidad y texto de transmisión internacional que usa la web
 * (apps/web/src/lib/legal-consents.ts). Casilla separada, sin marcar por defecto y obligatoria.
 */
export const INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE = "INTERNATIONAL_TRANSMISSION" as const;

export const INTERNATIONAL_TRANSMISSION_CONSENT_LABEL =
  "Autorizo por separado la transmisión internacional de mis datos personales, con el alcance informado en el documento vigente.";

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
  const idFor = (kind: string) =>
    documents.find((document) => document.kind === kind && document.id)?.id;
  const courierTerms = idFor("TERMS_COURIER");
  const authorization = idFor("DATA_PROCESSING_AUTH");
  const sensitive = idFor("DOCUMENT_PROCESSING");
  if (!sensitive) return null;
  if (courierTerms || authorization) {
    return courierTerms && authorization
      ? {
          TERMS_COURIER: courierTerms,
          DATA_PROCESSING_AUTH: authorization,
          DOCUMENT_PROCESSING: sensitive,
        }
      : null;
  }
  const legacyTerms = idFor("TERMS");
  const legacyAuthorization = idFor("PRIVACY_NOTICE");
  return legacyTerms && legacyAuthorization
    ? { TERMS: legacyTerms, PRIVACY_NOTICE: legacyAuthorization, DOCUMENT_PROCESSING: sensitive }
    : null;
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
  consents: CourierRegistrationConsents & { marketingAccepted: false };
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
      marketingAccepted: false,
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

export type MobileNotice = { id: string; template: string; createdAt: string };

export function normalizeMobileNotices(body: unknown): MobileNotice[] {
  const items = typeof body === "object" && body !== null && "items" in body ? body.items : null;
  if (!Array.isArray(items)) return [];
  const output: MobileNotice[] = [];
  const ids = new Set<string>();
  for (const raw of items.slice(0, 30)) {
    if (typeof raw !== "object" || raw === null) continue;
    const { id, template, createdAt } = raw as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(id) ||
      ids.has(id) ||
      typeof template !== "string" ||
      !/^[A-Z_]{1,80}$/.test(template) ||
      typeof createdAt !== "string" ||
      !Number.isFinite(Date.parse(createdAt))
    )
      continue;
    ids.add(id);
    output.push({ id, template, createdAt });
  }
  return output;
}

export class CourierApiClient {
  private token: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = (input, init) => {
      const { formData, ...rest } = init ?? {};
      return fetch(input, { ...rest, ...(formData ? { body: formData } : {}) });
    },
  ) {}

  setToken(token: string | null): void {
    this.token = token;
  }

  private async request<T>(
    path: string,
    method: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
    formData?: FormData,
  ): Promise<T> {
    const headers: Record<string, string> = {
      ...(formData ? {} : { "content-type": "application/json" }),
      ...extraHeaders,
    };
    if (this.token !== null) {
      headers["authorization"] = `Bearer ${this.token}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        controller.abort();
      },
      formData ? 90_000 : 20_000,
    );
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(formData ? { formData } : {}),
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
    } finally {
      clearTimeout(timer);
    }
  }

  async recentNotices(): Promise<MobileNotice[]> {
    return normalizeMobileNotices(
      await this.request<{ items?: unknown }>("/v1/devices/notifications/recent", "GET"),
    );
  }

  async me(): Promise<{ mustChangePassword: boolean }> {
    return this.request("/v1/auth/me", "GET");
  }

  async logout(): Promise<void> {
    await this.request("/v1/auth/logout", "POST");
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request("/v1/auth/change-password", "POST", { currentPassword, newPassword });
  }

  async getProfile(): Promise<CourierProfile | null> {
    try {
      return await this.request<CourierProfile>("/v1/couriers/me", "GET");
    } catch (error) {
      if (error instanceof CourierApiError && error.status === 404) return null;
      throw error;
    }
  }

  async checkConsent(purpose: "GEOLOCATION" | "DOCUMENT_STORAGE"): Promise<boolean> {
    const data = await this.request<{ active: unknown }>(
      `/v1/consents/current?purpose=${encodeURIComponent(purpose)}`,
      "GET",
    );
    return data.active === true;
  }

  async grantDocumentConsent(legalDocumentId: string): Promise<void> {
    await this.request("/v1/consents", "POST", {
      legalDocumentId,
      purpose: "DOCUMENT_STORAGE",
      channel: "MOBILE",
    });
  }

  async getAvailableOffers(): Promise<AvailableCourierOffer[]> {
    const data = await this.request<{ offers?: unknown }>("/v1/offers/available", "GET");
    if (!Array.isArray(data.offers)) return [];
    return data.offers.flatMap((item: unknown) => {
      if (typeof item !== "object" || item === null) return [];
      const offer = item as Record<string, unknown>;
      const id = offer["offerId"] ?? offer["id"];
      const orderId = offer["orderId"];
      const expiresAt = offer["expiresAt"];
      const deliveryFeeCop = offer["deliveryFeeCop"];
      const pickupAddress = offer["pickupAddress"];
      const dropoffAddress = offer["dropoffAddress"];
      const mode = offer["mode"];
      if (
        typeof id !== "string" ||
        typeof orderId !== "string" ||
        typeof expiresAt !== "string" ||
        !Number.isFinite(Date.parse(expiresAt)) ||
        typeof deliveryFeeCop !== "number" ||
        !Number.isFinite(deliveryFeeCop) ||
        typeof pickupAddress !== "string" ||
        typeof dropoffAddress !== "string"
      )
        return [];
      return [
        {
          id,
          orderId,
          expiresAt,
          deliveryFeeCop,
          pickupAddress,
          dropoffAddress,
          status: "PENDING",
          ...(mode === "OPEN" || mode === "DIRECT" ? { mode } : {}),
        },
      ];
    });
  }

  async getActiveOrder(): Promise<CourierOrderState | null> {
    const data = await this.request<{ role: string; orders?: CourierOrderState[] }>(
      "/v1/orders/mine",
      "GET",
    );
    if (data.role !== "COURIER" || !Array.isArray(data.orders)) return null;
    const active = data.orders.find((order) =>
      ["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP", "PICKED_UP", "AT_DROPOFF"].includes(
        order.status,
      ),
    );
    if (!active) return null;
    const view: CourierOrderState = { id: active.id, status: active.status };
    const beforePickup = ["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"].includes(active.status);
    for (const key of [
      "customerPhone",
      "pickupAddress",
      "dropoffAddress",
      "restaurantName",
    ] as const) {
      if (typeof active[key] === "string") view[key] = active[key];
    }
    if (beforePickup && typeof active.restaurantPhone === "string")
      view.restaurantPhone = active.restaurantPhone;
    for (const key of [
      "pickupLongitude",
      "pickupLatitude",
      "dropoffLongitude",
      "dropoffLatitude",
    ] as const) {
      const value = active[key];
      if (
        typeof value === "number" &&
        Number.isFinite(value) &&
        (!key.startsWith("pickup") || beforePickup)
      )
        view[key] = value;
    }
    return view;
  }

  async cancelOrder(orderId: string, reason: string): Promise<{ status: string }> {
    return this.request(`/v1/orders/${encodeURIComponent(orderId)}/cancel`, "POST", { reason });
  }

  async saveVehicle(input: VehicleInput): Promise<{ id: string; type: VehicleType }> {
    return this.request("/v1/couriers/me/vehicle", "POST", input);
  }

  async uploadDocument(
    type: DocumentType,
    file: UploadFile,
    declaredExpiresOn?: string,
  ): Promise<{ id: string }> {
    const form = new FormData();
    form.append("type", type);
    if (declaredExpiresOn) form.append("declaredExpiresOn", declaredExpiresOn);
    // React Native acepta un objeto uri/name/type como parte binaria, no un Blob del DOM.
    form.append("file", file as unknown as Blob);
    return this.request("/v1/couriers/me/documents", "POST", undefined, undefined, form);
  }

  async submitVerification(): Promise<{ id: string; status: "PENDING_HUMAN" | "NEEDS_CHANGES" }> {
    return this.request("/v1/couriers/me/verification-cases", "POST");
  }

  async getPublishedLegalDocument(
    kind: MobilePublicLegalKind,
  ): Promise<PublishedLegalDocument | null> {
    if (!MOBILE_PUBLIC_LEGAL_KINDS.includes(kind)) {
      throw new Error("Este documento no está disponible en la app.");
    }
    try {
      const result = await this.request<Partial<PublishedLegalDocument> | null>(
        `/v1/legal-documents/current/${kind}`,
        "GET",
      );
      if (
        !result ||
        result.kind !== kind ||
        typeof result.id !== "string" ||
        !result.id ||
        typeof result.version !== "string" ||
        !result.version ||
        typeof result.content !== "string" ||
        !result.content.trim() ||
        typeof result.contentHash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(result.contentHash) ||
        typeof result.effectiveFrom !== "string" ||
        !Number.isFinite(Date.parse(result.effectiveFrom))
      ) {
        throw new Error("No pudimos comprobar el texto y la versión vigentes.");
      }
      return result as PublishedLegalDocument;
    } catch (error) {
      if (error instanceof CourierApiError && error.status === 404) return null;
      throw error;
    }
  }

  async getLegalAcceptance(): Promise<LegalAcceptanceRequirement[]> {
    const response = await this.request<{
      requirements?: Array<LegalAcceptanceRequirement | null>;
    } | null>("/v1/legal-documents/acceptance", "GET");
    if (!Array.isArray(response?.requirements))
      throw new Error("No pudimos consultar las aceptaciones.");
    return response.requirements.filter(
      (item): item is LegalAcceptanceRequirement =>
        item?.role === "COURIER" &&
        ["TERMS_ACCEPTANCE", "ACCOUNT", "DOCUMENT_STORAGE", "INTERNATIONAL_TRANSMISSION"].includes(
          item.purpose,
        ) &&
        MOBILE_PUBLIC_LEGAL_KINDS.includes(item.kind as MobilePublicLegalKind),
    );
  }

  async acceptLegalRequirement(
    requirement: LegalAcceptanceRequirement,
    document: PublishedLegalDocument,
  ): Promise<void> {
    if (
      !requirement.current ||
      requirement.accepted ||
      requirement.role !== "COURIER" ||
      requirement.kind !== document.kind ||
      requirement.current.id !== document.id ||
      requirement.current.contentHash !== document.contentHash ||
      requirement.current.version !== document.version
    ) {
      throw new Error("La versión ya no coincide. Consulta la vigente e inténtalo de nuevo.");
    }
    const result = await this.request<{ legalDocumentId?: string } | null>(
      "/v1/legal-documents/acceptance",
      "POST",
      {
        role: requirement.role,
        purpose: requirement.purpose,
        legalDocumentId: document.id,
        accepted: true,
        channel: "MOBILE",
      },
    );
    if (result?.legalDocumentId !== document.id) {
      throw new Error("No pudimos comprobar el registro de tu aceptación.");
    }
  }

  async getCurrentLegalDocuments(): Promise<CurrentLegalDocument[]> {
    const docs = await this.request<{
      documents?: CurrentLegalDocument[];
    }>("/v1/legal-documents/current", "GET");
    return Array.isArray(docs.documents) ? docs.documents : [];
  }

  async login(
    identifier: string,
    password: string,
  ): Promise<{ token: string; mustChangePassword?: boolean }> {
    const trimmed = identifier.trim();
    const payload = trimmed.includes("@")
      ? { email: trimmed, password, client: "MOBILE" }
      : { phoneE164: trimmed, password, client: "MOBILE" };
    const res = await this.request<{ token: string; mustChangePassword?: boolean }>(
      "/v1/auth/login",
      "POST",
      payload,
    );
    this.token = res.token;
    return res;
  }

  async registerCourier(
    input: CourierRegisterInput,
  ): Promise<{ token: string; mustChangePassword?: boolean }> {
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
      const res = await this.request<{ token: string; mustChangePassword?: boolean }>(
        "/v1/auth/register",
        "POST",
        payload,
      );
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

  async revokeCurrentGeolocationConsent(): Promise<{ revoked: true }> {
    const result = await this.request<{ revoked?: unknown } | null>(
      "/v1/consents/geolocation/revoke",
      "POST",
      {},
    );
    if (result?.revoked !== true) {
      throw new Error("No se pudo confirmar la revocación.");
    }
    return { revoked: true };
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

import { Injectable, Optional } from "@nestjs/common";
import { AuditRecorder } from "../audit/audit.service.js";
import { LEGAL_DOCUMENT_NOT_CURRENT_CODE } from "../privacy/legal-documents.js";
import { RateLimitService } from "../rate-limit/rate-limit.service.js";
import { generateTemporaryPassword, hashPassword, verifyPassword } from "./password.js";
import { parseColombianPhone } from "./phone.js";
import {
  assertLoginAllowed,
  clearLoginFailures,
  LoginLimitedError,
  recordLoginFailure,
} from "./login-throttle.js";
import {
  IdentityRepository,
  InvalidLegalDocumentError,
  LegalDocumentNotCurrentError,
  MissingLegalVersionError,
  OutdatedLegalVersionError,
  type PublicUser,
  type RecordedRegistrationConsent,
  type RegistrationDocumentKind,
  type RegistrationDocumentsMap,
} from "./identity.repository.js";
import { createSessionToken, hashSessionToken } from "./session-token.js";
import { readSessionCookie } from "./session-cookie.js";

export type ClientKind = "WEB" | "MOBILE" | "ADMIN";

export type Credentials = {
  email: string | null;
  phoneE164: string | null;
  password: string;
  client: ClientKind;
};

export type ChangePasswordInput = {
  currentPassword: string;
  newPassword: string;
};

export type AdminResetPasswordInput = {
  email: string | null;
  phoneE164: string | null;
  reason: string;
};

export class AuthError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions & { details?: Record<string, unknown> },
  ) {
    super(message, options);
    this.name = "AuthError";
    if (options?.details !== undefined) {
      this.details = options.details;
    }
  }
}

const INVALID = "Credenciales inválidas";
const ADMIN_RESET_REASON_MIN = 5;
const ADMIN_RESET_REASON_MAX = 200;
let dummyPasswordHash: Promise<string> | undefined;

// Hash de relleno para igualar el costo del login de un usuario inexistente; se calcula una sola vez y de forma perezosa.
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword("marcador-interno-no-es-una-clave").catch((error: unknown) => {
    dummyPasswordHash = undefined;
    throw error;
  });
  return dummyPasswordHash;
}
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_REGISTRATION_DOCUMENT_KINDS = new Set<string>([
  "TERMS",
  "TERMS_RESTAURANT",
  "TERMS_COURIER",
  "DATA_PROCESSING_AUTH",
  "PRIVACY_NOTICE",
  "DOCUMENT_PROCESSING",
  "MARKETING_CONSENT",
]);

export type RegistrationRole = "CUSTOMER" | "RESTAURANT" | "COURIER";

export type RegistrationConsentsPayload = {
  version: string;
  requestedVersion?: string;
  requestedDocuments?: RegistrationDocumentsMap;
  termsAccepted: boolean;
  privacyAccepted: boolean;
  /** ORDEN 044: casilla propia y obligatoria para la transmisión internacional (EE. UU.). */
  internationalTransmissionAccepted: boolean;
  sensitiveDataAccepted: boolean;
  marketingAccepted: boolean;
};

export type RegistrationInput = Credentials & {
  role: RegistrationRole;
  consents: RegistrationConsentsPayload;
};

export const CURRENT_LEGAL_VERSION = "0.1-borrador";

@Injectable()
export class IdentityService {
  constructor(
    private readonly repository: IdentityRepository,
    private readonly audit: AuditRecorder,
    @Optional() private readonly rateLimit?: RateLimitService,
  ) {}

  async register(
    input: RegistrationInput,
    meta?: { ip?: string; userAgent?: string },
  ): Promise<{
    user: PublicUser;
    token: string;
    legalVersion: string;
    consentPurposes: string[];
    consents: RecordedRegistrationConsent[];
  }> {
    const passwordHash = await hashPassword(input.password);
    try {
      const { user, consentPurposes, legalVersion, consents } =
        await this.repository.insertUserWithConsents({
          email: input.email,
          phoneE164: input.phoneE164,
          passwordHash,
          role: input.role,
          consents: {
            ...input.consents,
            channel: input.client,
            ...(meta?.ip === undefined ? {} : { ip: meta.ip }),
            ...(meta?.userAgent === undefined ? {} : { userAgent: meta.userAgent }),
          },
        });
      const token = await this.openSession(user.id, input.client);
      return { user, token, legalVersion, consentPurposes, consents };
    } catch (error) {
      if (error instanceof LegalDocumentNotCurrentError) {
        throw new AuthError(422, error.message, {
          cause: error,
          details: {
            code: LEGAL_DOCUMENT_NOT_CURRENT_CODE,
            ...(error.currentLegalDocumentId !== undefined
              ? { currentLegalDocumentId: error.currentLegalDocumentId }
              : {}),
          },
        });
      }
      if (error instanceof OutdatedLegalVersionError) {
        throw new AuthError(422, error.message, {
          cause: error,
          ...(error.currentDocuments !== undefined
            ? { details: { currentDocuments: error.currentDocuments } }
            : {}),
        });
      }
      if (error instanceof MissingLegalVersionError || error instanceof InvalidLegalDocumentError) {
        throw new AuthError(422, error.message, { cause: error });
      }
      if (isUniqueViolation(error)) {
        throw new AuthError(409, "Ya existe una cuenta con esos datos", { cause: error });
      }
      throw error;
    }
  }

  async login(input: Credentials, ip = "unknown"): Promise<{ user: PublicUser; token: string }> {
    const key = loginKey(input);
    if (this.rateLimit !== undefined) {
      await this.rateLimit.assertLoginAllowed(key, ip);
    } else {
      assertLoginAllowed(key);
    }
    const stored =
      input.email !== null
        ? await this.repository.findByEmail(input.email)
        : await this.repository.findByPhone(input.phoneE164 ?? "");
    const hash = stored?.passwordHash ?? (await getDummyPasswordHash());
    const matches = await verifyPassword(input.password, hash);
    if (stored === null || stored.passwordHash === null || !matches || stored.status !== "ACTIVE") {
      if (this.rateLimit !== undefined) {
        await this.rateLimit.recordLoginFailure(key, ip);
      } else {
        recordLoginFailure(key);
      }
      await this.audit.record({
        actorId: stored?.id ?? null,
        actorKind: "SYSTEM",
        action: "auth.login_failed",
        entityType: "user",
        entityId: stored?.id ?? "00000000-0000-0000-0000-000000000000",
        reason: "invalid_credentials",
      });
      throw new AuthError(401, INVALID);
    }
    if (this.rateLimit !== undefined) {
      await this.rateLimit.clearLoginFailures(key, ip);
    } else {
      clearLoginFailures(key);
    }
    const token = await this.openSession(stored.id, input.client);
    return {
      user: {
        id: stored.id,
        email: stored.email,
        phoneE164: stored.phoneE164,
        status: stored.status,
        mustChangePassword: stored.mustChangePassword,
      },
      token,
    };
  }

  async me(headers: { cookie?: string; authorization?: string }): Promise<PublicUser> {
    const session = await this.sessionFromHeaders(headers);
    if (session === null) {
      throw new AuthError(401, "Sesión inválida");
    }
    const user = await this.repository.findById(session.userId);
    if (user === null || user.status !== "ACTIVE") {
      throw new AuthError(401, "Sesión inválida");
    }
    return user;
  }

  async logout(headers: { cookie?: string; authorization?: string }): Promise<void> {
    const session = await this.sessionFromHeaders(headers);
    if (session === null) {
      throw new AuthError(401, "Sesión inválida");
    }
    await this.repository.revokeSession(session.id);
  }

  async changePassword(
    headers: { cookie?: string; authorization?: string },
    input: ChangePasswordInput,
    ip = "unknown",
  ): Promise<{ ok: true; mustChangePassword: false }> {
    const session = await this.sessionFromHeaders(headers);
    if (session === null) {
      throw new AuthError(401, "Sesión inválida");
    }
    const throttleKey = `change-pwd:${session.userId}`;
    if (this.rateLimit !== undefined) {
      await this.rateLimit.assertLoginAllowed(throttleKey, ip);
    } else {
      assertLoginAllowed(throttleKey);
    }
    const stored = await this.repository.findStoredById(session.userId);
    const hash = stored?.passwordHash ?? (await getDummyPasswordHash());
    const matches = await verifyPassword(input.currentPassword, hash);
    if (stored === null || stored.passwordHash === null || !matches || stored.status !== "ACTIVE") {
      if (this.rateLimit !== undefined) {
        await this.rateLimit.recordLoginFailure(throttleKey, ip);
      } else {
        recordLoginFailure(throttleKey);
      }
      throw new AuthError(401, "La contraseña actual no es correcta");
    }
    if (this.rateLimit !== undefined) {
      await this.rateLimit.clearLoginFailures(throttleKey, ip);
    } else {
      clearLoginFailures(throttleKey);
    }
    const newHash = await hashPassword(input.newPassword);
    const updated = await this.repository.changePasswordForUser({
      userId: session.userId,
      currentSessionId: session.id,
      passwordHash: newHash,
    });
    if (!updated) {
      throw new AuthError(401, "Sesión inválida");
    }
    return { ok: true, mustChangePassword: false };
  }

  async resetPasswordByAdmin(input: {
    actorId: string;
    email: string | null;
    phoneE164: string | null;
    reason: string;
  }): Promise<{ temporaryPassword: string }> {
    const target =
      input.email !== null
        ? await this.repository.findByEmail(input.email)
        : await this.repository.findByPhone(input.phoneE164 ?? "");
    if (target === null) {
      throw new AuthError(404, "No se encontró ninguna cuenta con esos datos");
    }
    if (target.id === input.actorId) {
      throw new AuthError(422, "Usa Cambiar contraseña");
    }
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const updated = await this.repository.resetPasswordByAdmin({
      targetUserId: target.id,
      passwordHash,
      actorId: input.actorId,
      reason: input.reason,
    });
    if (!updated) {
      throw new AuthError(404, "No se encontró ninguna cuenta con esos datos");
    }
    return { temporaryPassword };
  }

  async authenticate(headers: {
    cookie?: string;
    authorization?: string;
  }): Promise<{ userId: string; sessionId: string; mustChangePassword: boolean } | null> {
    const session = await this.sessionFromHeaders(headers);
    if (session === null) {
      return null;
    }
    return {
      userId: session.userId,
      sessionId: session.id,
      mustChangePassword: session.mustChangePassword,
    };
  }

  private async openSession(userId: string, client: ClientKind): Promise<string> {
    const token = createSessionToken();
    await this.repository.insertSession({
      userId,
      tokenHash: token.hash,
      client,
    });
    return token.raw;
  }

  private async sessionFromHeaders(headers: { cookie?: string; authorization?: string }) {
    const raw = bearer(headers.authorization) ?? readSessionCookie(headers.cookie);
    if (raw === undefined) {
      return null;
    }
    const session = await this.repository.findSession(hashSessionToken(raw));
    if (
      session === null ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      session.userStatus !== "ACTIVE"
    ) {
      return null;
    }
    return session;
  }
}

export function parseCredentials(body: unknown): Credentials {
  if (!isRecord(body)) {
    throw new AuthError(400, "El cuerpo debe ser un objeto");
  }
  const email = optionalString(body["email"]);
  const phone = optionalString(body["phoneE164"]);
  const password = optionalString(body["password"]);
  const client = optionalString(body["client"]);
  if (password === null || password.length < 12 || password.length > 72) {
    throw new AuthError(400, "La contraseña debe tener entre 12 y 72 caracteres");
  }
  if (client !== "WEB" && client !== "MOBILE" && client !== "ADMIN") {
    throw new AuthError(400, "El cliente debe ser WEB, MOBILE o ADMIN");
  }
  if (email === null && phone === null) {
    throw new AuthError(400, "Hace falta un correo o un teléfono");
  }
  let parsedPhone: string | null = null;
  if (phone !== null) {
    try {
      parsedPhone = parseColombianPhone(phone);
    } catch (error) {
      throw new AuthError(400, error instanceof Error ? error.message : "Teléfono inválido");
    }
  }
  const parsedEmail = email === null ? null : parseEmail(email);
  return { email: parsedEmail, phoneE164: parsedPhone, password, client };
}

export function parseRegistrationInput(body: unknown): RegistrationInput {
  const credentials = parseCredentials(body);
  if (!isRecord(body)) {
    throw new AuthError(400, "El cuerpo debe ser un objeto");
  }
  const rawRole = optionalString(body["role"]);
  const role: RegistrationRole =
    rawRole === "COURIER" || rawRole === "RESTAURANT" || rawRole === "CUSTOMER"
      ? rawRole
      : rawRole === null
        ? "CUSTOMER"
        : (() => {
            throw new AuthError(400, "El rol debe ser CUSTOMER, RESTAURANT o COURIER");
          })();

  const rawConsents = body["consents"];
  if (!isRecord(rawConsents)) {
    throw new AuthError(
      422,
      "Debes aceptar los Términos y Condiciones y la Autorización de Tratamiento de Datos Personales para registrarte",
    );
  }
  const termsAccepted = rawConsents["termsAccepted"] === true;
  const privacyAccepted = rawConsents["privacyAccepted"] === true;
  const internationalTransmissionAccepted =
    rawConsents["internationalTransmissionAccepted"] === true;
  const sensitiveDataAccepted = rawConsents["sensitiveDataAccepted"] === true;
  const marketingAccepted = rawConsents["marketingAccepted"] === true;
  const rawVersion = optionalString(rawConsents["version"]);
  const version = rawVersion ?? CURRENT_LEGAL_VERSION;
  if (version.length > 20) {
    throw new AuthError(400, "La versión legal es inválida");
  }

  if (!termsAccepted || !privacyAccepted) {
    throw new AuthError(
      422,
      "Debes aceptar los Términos y Condiciones y la Autorización de Tratamiento de Datos Personales para registrarte",
    );
  }
  if (!internationalTransmissionAccepted) {
    throw new AuthError(
      422,
      "Debes autorizar por separado la transmisión internacional de tus datos conforme al documento vigente para registrarte",
    );
  }
  if (role === "COURIER" && !sensitiveDataAccepted) {
    throw new AuthError(
      422,
      "Los domiciliarios deben autorizar el tratamiento de sus documentos de verificación para verificar su identidad",
    );
  }

  const rawDocuments = rawConsents["documents"];
  let requestedDocuments: RegistrationDocumentsMap | undefined;
  if (rawDocuments !== undefined) {
    if (!isRecord(rawDocuments)) {
      throw new AuthError(422, "Los documentos legales enviados no son válidos");
    }
    const parsedDocs: RegistrationDocumentsMap = {};
    for (const [key, value] of Object.entries(rawDocuments)) {
      if (value === undefined) {
        continue;
      }
      if (!ALLOWED_REGISTRATION_DOCUMENT_KINDS.has(key)) {
        throw new AuthError(422, "Los documentos legales enviados no son válidos");
      }
      if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
        throw new AuthError(422, "El identificador del documento legal es inválido");
      }
      parsedDocs[key as RegistrationDocumentKind] = value;
    }
    const roleKind =
      role === "RESTAURANT" ? "TERMS_RESTAURANT" : role === "COURIER" ? "TERMS_COURIER" : "TERMS";
    const allowedKinds: RegistrationDocumentKind[] = [
      "TERMS",
      roleKind,
      "PRIVACY_NOTICE",
      "DATA_PROCESSING_AUTH",
    ];
    if (sensitiveDataAccepted) allowedKinds.push("DOCUMENT_PROCESSING");
    if (marketingAccepted) allowedKinds.push("MARKETING_CONSENT");
    if (
      Object.keys(parsedDocs).some((key) => !allowedKinds.includes(key as RegistrationDocumentKind))
    ) {
      throw new AuthError(422, "Los documentos legales enviados no son válidos");
    }
    if (
      !(parsedDocs[roleKind] ?? parsedDocs.TERMS) ||
      !(parsedDocs.DATA_PROCESSING_AUTH ?? parsedDocs.PRIVACY_NOTICE) ||
      (sensitiveDataAccepted && !parsedDocs.DOCUMENT_PROCESSING)
    ) {
      throw new AuthError(422, "Faltan documentos legales requeridos para completar el registro");
    }
    requestedDocuments = parsedDocs;
  }

  return {
    ...credentials,
    role,
    consents: {
      version,
      ...(rawVersion !== null ? { requestedVersion: rawVersion } : {}),
      ...(requestedDocuments !== undefined ? { requestedDocuments } : {}),
      termsAccepted,
      privacyAccepted,
      internationalTransmissionAccepted,
      sensitiveDataAccepted,
      marketingAccepted,
    },
  };
}

export function parseChangePasswordInput(body: unknown): ChangePasswordInput {
  if (!isRecord(body)) {
    throw new AuthError(400, "El cuerpo debe ser un objeto");
  }
  const rawCurrent = body["currentPassword"];
  const rawNew = body["newPassword"];
  if (typeof rawCurrent !== "string" || rawCurrent.length === 0 || rawCurrent.length > 72) {
    throw new AuthError(400, "Debes ingresar tu contraseña actual");
  }
  if (typeof rawNew !== "string" || rawNew.length < 12 || rawNew.length > 72) {
    throw new AuthError(400, "La nueva contraseña debe tener entre 12 y 72 caracteres");
  }
  if (rawNew === rawCurrent) {
    throw new AuthError(422, "La nueva contraseña debe ser distinta de la actual");
  }
  return { currentPassword: rawCurrent, newPassword: rawNew };
}

export function parseAdminResetPasswordInput(body: unknown): AdminResetPasswordInput {
  if (!isRecord(body)) {
    throw new AuthError(400, "El cuerpo debe ser un objeto");
  }
  const email = optionalString(body["email"]);
  const phone = optionalString(body["phoneE164"]);
  const reason = optionalString(body["reason"]);
  if ((email === null && phone === null) || (email !== null && phone !== null)) {
    throw new AuthError(400, "Indica exactamente un correo o un teléfono");
  }
  if (
    reason === null ||
    reason.length < ADMIN_RESET_REASON_MIN ||
    reason.length > ADMIN_RESET_REASON_MAX
  ) {
    throw new AuthError(
      400,
      `El motivo debe tener entre ${String(ADMIN_RESET_REASON_MIN)} y ${String(ADMIN_RESET_REASON_MAX)} caracteres`,
    );
  }
  let parsedPhone: string | null = null;
  if (phone !== null) {
    try {
      parsedPhone = parseColombianPhone(phone);
    } catch (error) {
      throw new AuthError(400, error instanceof Error ? error.message : "Teléfono inválido");
    }
  }
  const parsedEmail = email === null ? null : parseEmail(email);
  return { email: parsedEmail, phoneE164: parsedPhone, reason };
}

export { LoginLimitedError };

function loginKey(input: Credentials): string {
  return input.email ?? input.phoneE164 ?? "sin-identificador";
}

function parseEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AuthError(400, "El correo no es válido");
  }
  return email;
}

function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new AuthError(400, "Los campos de texto deben ser cadenas");
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bearer(header: string | undefined): string | undefined {
  if (header === undefined || !header.startsWith("Bearer ")) {
    return undefined;
  }
  const token = header.slice("Bearer ".length).trim();
  return token === "" ? undefined : token;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

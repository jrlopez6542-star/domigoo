import { evidenceMetaFromRequest } from "./evidence-meta.js";
import { ACCEPTANCE_PURPOSES, ACCEPTANCE_ROLES, PUBLIC_LEGAL_KINDS } from "./legal-acceptance.js";
import {
  Body,
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AdminRoles, forbiddenAdminRole } from "../identity/admin-roles.js";
import { AdminGuard, PlatformRolesGuard, type AdminRequest } from "../identity/admin.guard.js";
import { SessionGuard, type AuthenticatedRequest } from "../identity/session.guard.js";
import {
  CONSENT_PURPOSES,
  LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_NOT_CURRENT_CODE,
  LEGAL_DOCUMENT_NOT_DRAFT_CODE,
  type LegalDocumentStatus,
} from "./legal-documents.js";
import { PrivacyRepository } from "./privacy.repository.js";

const KINDS = LEGAL_DOCUMENT_KINDS;
const PURPOSES = CONSENT_PURPOSES;
const CHANNELS = ["WEB", "MOBILE", "ADMIN"] as const;
const DSR_TYPES = new Set(["ACCESS", "CORRECTION", "DELETION", "REVOCATION", "COMPLAINT"]);

@ApiTags("privacidad")
@Controller("v1")
export class PrivacyController {
  constructor(private readonly privacy: PrivacyRepository) {}

  @Get("legal-documents/current")
  @ApiOperation({
    summary:
      "Devuelve las versiones vigentes (PUBLISHED con effectiveFrom <= ahora) de los documentos legales",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["documents"],
      properties: {
        documents: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "kind", "version", "contentHash"],
            properties: {
              id: { type: "string", format: "uuid" },
              kind: { type: "string", enum: [...LEGAL_DOCUMENT_KINDS] },
              version: { type: "string" },
              contentHash: { type: "string" },
            },
          },
        },
      },
    },
  })
  async currentDocuments(): Promise<{
    documents: Array<{ id: string; kind: string; version: string; contentHash: string }>;
  }> {
    return { documents: await this.privacy.listCurrentDocuments() };
  }

  @Get("legal-documents/current/:kind")
  async getPublicDocument(@Param("kind") kind: string) {
    const allowed = PUBLIC_LEGAL_KINDS.find((value) => value === kind);
    if (!allowed) throw new NotFoundException();
    const doc = await this.privacy.getPublicDocument(allowed);
    if (!doc) throw new NotFoundException();
    return doc;
  }

  @Get("legal-documents/acceptance")
  @UseGuards(SessionGuard)
  async getLegalAcceptance(@Req() request: AuthenticatedRequest) {
    const userId = request.auth?.userId;
    if (!userId) throw new NotFoundException();
    return { requirements: await this.privacy.getLegalAcceptance(userId) };
  }

  @Post("legal-documents/acceptance")
  @UseGuards(SessionGuard)
  async acceptLegalDocument(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    const userId = request.auth?.userId;
    if (!userId) throw new NotFoundException();
    const payload =
      typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const role = ACCEPTANCE_ROLES.find((value) => value === payload["role"]);
    const purpose = ACCEPTANCE_PURPOSES.find((value) => value === payload["purpose"]);
    const channel = (["WEB", "MOBILE"] as const).find((value) => value === payload["channel"]);
    const legalDocumentId = payload["legalDocumentId"];
    if (
      payload["accepted"] !== true ||
      !role ||
      !purpose ||
      !channel ||
      typeof legalDocumentId !== "string" ||
      !UUID_PATTERN.test(legalDocumentId)
    ) {
      throw new HttpException({ code: "LEGAL_ACCEPTANCE_INVALID" }, 422);
    }
    const saved = await this.privacy.acceptLegalDocument({
      userId,
      role,
      purpose,
      channel,
      legalDocumentId,
      ...evidenceMetaFromRequest(request),
    });
    if (!saved?.allowed) throw new HttpException({ code: "LEGAL_SCOPE_FORBIDDEN" }, 403);
    if (!saved.id || !saved.legalDocumentId) {
      throw new HttpException(
        { code: LEGAL_DOCUMENT_NOT_CURRENT_CODE, currentLegalDocumentId: saved.currentId },
        422,
      );
    }
    return { id: saved.id, legalDocumentId: saved.legalDocumentId };
  }

  @Post("legal-documents")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN")
  @ApiOperation({
    summary:
      "Crea un documento legal en estado DRAFT por defecto (publicar exige status=PUBLISHED explícito y sin marcadores de borrador). Solo superadmin.",
  })
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["id", "kind", "contentHash", "version", "status", "effectiveFrom"],
      properties: {
        id: { type: "string", format: "uuid" },
        kind: { type: "string", enum: [...LEGAL_DOCUMENT_KINDS] },
        version: { type: "string" },
        contentHash: { type: "string" },
        status: { type: "string", enum: ["DRAFT", "PUBLISHED"] },
        effectiveFrom: { type: "string", format: "date-time", nullable: true },
      },
    },
  })
  async publish(
    @Body() body: unknown,
    @Req() request?: AdminRequest,
  ): Promise<{
    id: string;
    kind: string;
    contentHash: string;
    version: string;
    status: LegalDocumentStatus;
    effectiveFrom: string | null;
  }> {
    const parsed = readDocument(body);
    if (!parsed.ok) {
      if (parsed.reason === "invalid-effective-from") {
        throw new HttpException({ message: "La fecha de vigencia effectiveFrom es inválida" }, 422);
      }
      throw new NotFoundException();
    }
    if (parsed.value.version.length > 20) {
      throw new HttpException(
        { message: "La versión del documento legal no puede superar 20 caracteres" },
        422,
      );
    }
    const actorId = request?.auth?.userId;
    const document = await this.privacy.insertDocument({
      ...parsed.value,
      ...(actorId !== undefined ? { actorId } : {}),
    });
    if (document === "has_draft_markers") {
      throw new HttpException(
        {
          code: LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
          message: "El documento legal contiene marcadores de borrador y no puede publicarse",
        },
        422,
      );
    }
    if (document === "conflict") {
      throw new HttpException(
        { message: "Ya existe un documento legal con ese tipo y versión" },
        409,
      );
    }
    return {
      id: document.id,
      kind: document.kind,
      contentHash: document.contentHash,
      version: document.version,
      status: document.status,
      effectiveFrom: document.effectiveFrom,
    };
  }

  @Post("admin/legal-documents/drafts")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN")
  @ApiOperation({
    summary: "Crea un documento legal en estado DRAFT (no vigente) con auditoría. Solo superadmin.",
  })
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["id", "kind", "version", "contentHash", "status", "effectiveFrom"],
      properties: {
        id: { type: "string", format: "uuid" },
        kind: { type: "string", enum: [...LEGAL_DOCUMENT_KINDS] },
        version: { type: "string" },
        contentHash: { type: "string" },
        status: { type: "string", enum: ["DRAFT"] },
        effectiveFrom: { type: "string", format: "date-time", nullable: true },
      },
    },
  })
  async createDraft(
    @Body() body: unknown,
    @Req() request: AdminRequest,
  ): Promise<{
    id: string;
    kind: string;
    version: string;
    contentHash: string;
    status: "DRAFT";
    effectiveFrom: null;
  }> {
    const actorId = request.auth?.userId;
    if (actorId === undefined) {
      throw new NotFoundException();
    }
    const parsed = readDocument(body, "DRAFT");
    if (!parsed.ok) {
      throw new NotFoundException();
    }
    if (parsed.value.version.length > 20) {
      throw new HttpException(
        { message: "La versión del documento legal no puede superar 20 caracteres" },
        422,
      );
    }
    const document = await this.privacy.insertDocument({
      kind: parsed.value.kind,
      version: parsed.value.version,
      content: parsed.value.content,
      status: "DRAFT",
      actorId,
    });
    if (document === "conflict") {
      throw new HttpException(
        { message: "Ya existe un documento legal con ese tipo y versión" },
        409,
      );
    }
    if (document === "has_draft_markers") {
      throw new HttpException(
        {
          code: LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
          message: "El documento legal contiene marcadores de borrador y no puede publicarse",
        },
        422,
      );
    }
    return {
      id: document.id,
      kind: document.kind,
      version: document.version,
      contentHash: document.contentHash,
      status: "DRAFT",
      effectiveFrom: null,
    };
  }

  @Post("admin/legal-documents/:id/publish")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN")
  @ApiOperation({
    summary:
      "Publica un documento legal en estado DRAFT (DRAFT -> PUBLISHED con effectiveFrom) y audita la acción. Solo superadmin.",
  })
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["id", "kind", "version", "contentHash", "status", "effectiveFrom"],
      properties: {
        id: { type: "string", format: "uuid" },
        kind: { type: "string", enum: [...LEGAL_DOCUMENT_KINDS] },
        version: { type: "string" },
        contentHash: { type: "string" },
        status: { type: "string", enum: ["PUBLISHED"] },
        effectiveFrom: { type: "string", format: "date-time", nullable: true },
      },
    },
  })
  async publishDraft(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() request: AdminRequest,
  ): Promise<{
    id: string;
    kind: string;
    version: string;
    contentHash: string;
    status: "PUBLISHED";
    effectiveFrom: string | null;
  }> {
    const actorId = request.auth?.userId;
    if (actorId === undefined) {
      throw new NotFoundException();
    }
    if (!UUID_PATTERN.test(id)) {
      throw new HttpException({ message: "El identificador del documento legal es inválido" }, 422);
    }
    const parsedEffective = readOptionalEffectiveFrom(body);
    if (!parsedEffective.ok) {
      throw new HttpException({ message: "La fecha de vigencia effectiveFrom es inválida" }, 422);
    }
    const published = await this.privacy.publishDraftDocument({
      id,
      actorId,
      ...(parsedEffective.value !== undefined ? { effectiveFrom: parsedEffective.value } : {}),
    });
    if (published === "invalid") {
      throw new HttpException({ message: "El identificador del documento legal es inválido" }, 422);
    }
    if (published === "missing") {
      throw new NotFoundException();
    }
    if (published === "not_draft") {
      throw new HttpException(
        {
          code: LEGAL_DOCUMENT_NOT_DRAFT_CODE,
          message: "Solo se puede publicar un documento legal en estado DRAFT",
        },
        409,
      );
    }
    if (published === "has_draft_markers") {
      throw new HttpException(
        {
          code: LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
          message: "El documento legal contiene marcadores de borrador y no puede publicarse",
        },
        422,
      );
    }
    return {
      id: published.id,
      kind: published.kind,
      version: published.version,
      contentHash: published.contentHash,
      status: "PUBLISHED",
      effectiveFrom: published.effectiveFrom,
    };
  }

  @Post("consents")
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: "Registra un consentimiento sobre una versión concreta" })
  async grant(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ id: string; legalDocumentId: string }> {
    const userId = request.auth?.userId;
    if (userId === undefined) {
      throw new NotFoundException();
    }
    const parsed = readConsent(body);
    if (!parsed.ok) {
      if (parsed.reason === "invalid-document-id") {
        throw new HttpException(
          { message: "El identificador del documento legal es inválido" },
          422,
        );
      }
      throw new NotFoundException();
    }
    const ip = typeof request.ip === "string" ? request.ip.slice(0, 45) : undefined;
    const rawUa = request.headers["user-agent"];
    const userAgent = typeof rawUa === "string" ? rawUa.slice(0, 255) : undefined;
    const saved = await this.privacy.insertConsent({
      ...parsed.value,
      userId,
      ...(ip === undefined ? {} : { ip }),
      ...(userAgent === undefined ? {} : { userAgent }),
    });
    if (saved === "invalid") {
      throw new HttpException({ message: "El identificador del documento legal es inválido" }, 422);
    }
    if (saved === "missing") {
      throw new NotFoundException();
    }
    if (saved === "wrong_kind") {
      throw new HttpException(
        { message: "El documento no corresponde al propósito del consentimiento" },
        422,
      );
    }
    if ("kind" in saved) {
      if (saved.kind === "not_current") {
        throw new HttpException(
          {
            code: LEGAL_DOCUMENT_NOT_CURRENT_CODE,
            message: "El documento legal no está publicado ni vigente para este propósito",
            ...(saved.currentLegalDocumentId !== undefined
              ? { currentLegalDocumentId: saved.currentLegalDocumentId }
              : {}),
          },
          422,
        );
      }
      throw new HttpException(
        {
          message: "La versión del documento está desactualizada",
          currentLegalDocumentId: saved.currentLegalDocumentId,
        },
        422,
      );
    }
    return saved;
  }

  @Post("consents/geolocation/revoke")
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: "Revoca la geolocalización de la cuenta autenticada, sin enviar un ID" })
  async revokeCurrentGeolocation(@Req() request: AuthenticatedRequest): Promise<{ revoked: true }> {
    const userId = request.auth?.userId;
    if (userId === undefined) {
      throw new NotFoundException();
    }
    if (!(await this.privacy.revokeCurrentGeolocation(userId))) {
      throw new HttpException(
        { message: "No se pudo confirmar la revocación. Inténtalo de nuevo." },
        409,
      );
    }
    return { revoked: true };
  }

  @Post("consents/:id/revoke")
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: "Revoca un consentimiento sin borrar el registro" })
  async revoke(
    @Param("id") id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ revoked: true }> {
    const userId = request.auth?.userId;
    if (userId === undefined || !(await this.privacy.revoke(id, userId))) {
      throw new NotFoundException();
    }
    return { revoked: true };
  }

  @Get("consents/current")
  @UseGuards(SessionGuard)
  @ApiOperation({ summary: "Dice si hay un consentimiento vigente para el propósito" })
  async current(
    @Query("purpose") purpose: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ active: boolean }> {
    const userId = request.auth?.userId;
    if (userId === undefined || !isPurpose(purpose)) {
      throw new NotFoundException();
    }
    return { active: await this.privacy.isCurrent(userId, purpose) };
  }

  @Post("data-subject-requests")
  @UseGuards(SessionGuard)
  @ApiOperation({
    summary: "Crea una solicitud de habeas data (acceso, corrección, supresión o revocatoria)",
  })
  async createDsr(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ id: string; type: string; status: "OPEN" }> {
    const userId = request.auth?.userId;
    if (userId === undefined) {
      throw new NotFoundException();
    }
    const parsed = readDsr(body);
    if (parsed === null) {
      throw new HttpException({ message: "Tipo de solicitud de habeas data inválido" }, 422);
    }
    return this.privacy.createDataSubjectRequest({ userId, ...parsed });
  }

  @Get("admin/data-subject-requests")
  @UseGuards(PlatformRolesGuard)
  @AdminRoles("SUPERADMIN", "SECURITY")
  @ApiOperation({
    summary: "Lista las solicitudes de habeas data para seguridad o superadmin sin exponer PII",
  })
  async listAdminDsr(): Promise<
    Array<{
      id: string;
      type: string;
      status: string;
      note: string | null;
      openedAt: string;
      closedAt: string | null;
    }>
  > {
    return this.privacy.listDataSubjectRequests();
  }

  @Post("data-subject-requests/:id/process")
  @UseGuards(SessionGuard)
  @ApiOperation({
    summary:
      "Procesa una solicitud de habeas data (revoca geolocalización o anonimiza pedidos cerrados)",
  })
  async processDsr(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ id: string; status: string; anonymizedOrders: number }> {
    const actorUserId = request.auth?.userId;
    if (actorUserId === undefined) {
      throw new NotFoundException();
    }
    const action = readDsrAction(body);
    if (action === null) {
      throw new HttpException({ message: "Acción inválida (COMPLETE o DENY)" }, 422);
    }
    const result = await this.privacy.processDataSubjectRequest({ id, actorUserId, action });
    if (result === "missing") {
      throw new NotFoundException();
    }
    if (result === "forbidden") {
      throw forbiddenAdminRole();
    }
    if (result === "already_processed") {
      throw new HttpException({ message: "La solicitud de habeas data ya fue procesada" }, 409);
    }
    return result;
  }
}

function readDocument(
  body: unknown,
  forcedStatus?: "DRAFT",
):
  | {
      ok: true;
      value: {
        kind: (typeof KINDS)[number];
        version: string;
        content: string;
        status: "DRAFT" | "PUBLISHED";
        effectiveFrom?: Date;
      };
    }
  | { ok: false; reason: "invalid-payload" | "invalid-effective-from" } {
  if (
    !isRecord(body) ||
    typeof body["content"] !== "string" ||
    typeof body["version"] !== "string"
  ) {
    return { ok: false, reason: "invalid-payload" };
  }
  if (!isKind(body["kind"]) || body["version"].trim() === "" || body["content"].trim() === "") {
    return { ok: false, reason: "invalid-payload" };
  }
  const rawStatus = body["status"];
  let status: "DRAFT" | "PUBLISHED";
  if (forcedStatus !== undefined) {
    if (rawStatus !== undefined && rawStatus !== forcedStatus) {
      return { ok: false, reason: "invalid-payload" };
    }
    status = forcedStatus;
  } else if (rawStatus === undefined) {
    status = "DRAFT";
  } else if (rawStatus === "DRAFT" || rawStatus === "PUBLISHED") {
    status = rawStatus;
  } else {
    return { ok: false, reason: "invalid-payload" };
  }

  const effectiveParsed = readOptionalEffectiveFrom(body);
  if (!effectiveParsed.ok) {
    return { ok: false, reason: "invalid-effective-from" };
  }

  return {
    ok: true,
    value: {
      kind: body["kind"],
      version: body["version"].trim(),
      content: body["content"],
      status,
      ...(status === "PUBLISHED" && effectiveParsed.value !== undefined
        ? { effectiveFrom: effectiveParsed.value }
        : {}),
    },
  };
}

function readOptionalEffectiveFrom(
  body: unknown,
): { ok: true; value: Date | undefined } | { ok: false } {
  if (body === undefined || body === null) {
    return { ok: true, value: undefined };
  }
  if (!isRecord(body)) {
    return { ok: false };
  }
  const raw = body["effectiveFrom"];
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readConsent(
  body: unknown,
):
  | { ok: true; value: { legalDocumentId: string; purpose: string; channel: string } }
  | { ok: false; reason: "invalid-document-id" | "invalid-payload" } {
  if (!isRecord(body)) {
    return { ok: false, reason: "invalid-payload" };
  }
  const legalDocumentId = body["legalDocumentId"];
  if (typeof legalDocumentId !== "string" || !UUID_PATTERN.test(legalDocumentId)) {
    return { ok: false, reason: "invalid-document-id" };
  }
  if (!isPurpose(body["purpose"]) || !isChannel(body["channel"])) {
    return { ok: false, reason: "invalid-payload" };
  }
  return {
    ok: true,
    value: {
      legalDocumentId,
      purpose: body["purpose"],
      channel: body["channel"],
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isKind(value: unknown): value is (typeof KINDS)[number] {
  return KINDS.some((item) => item === value);
}

function isPurpose(value: unknown): value is (typeof PURPOSES)[number] {
  return PURPOSES.some((item) => item === value);
}

function isChannel(value: unknown): value is (typeof CHANNELS)[number] {
  return CHANNELS.some((item) => item === value);
}

function readDsr(body: unknown): { type: string; note?: string } | null {
  if (!isRecord(body) || typeof body["type"] !== "string" || !DSR_TYPES.has(body["type"])) {
    return null;
  }
  const note = typeof body["note"] === "string" ? body["note"].trim() : undefined;
  return {
    type: body["type"],
    ...(note !== undefined && note !== "" ? { note } : {}),
  };
}

function readDsrAction(body: unknown): "COMPLETE" | "DENY" | null {
  if (!isRecord(body)) {
    return null;
  }
  const action = body["action"];
  if (action === "COMPLETE" || action === "DENY") {
    return action;
  }
  return null;
}

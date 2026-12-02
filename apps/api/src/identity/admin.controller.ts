import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuditRecorder } from "../audit/audit.service.js";
import { Database } from "../database.js";
import { RateLimitService } from "../rate-limit/rate-limit.service.js";
import {
  ADMIN_RESTAURANT_LIST_STATUSES,
  decodeAdminRestaurantCursor,
  RestaurantRepository,
  type AdminRestaurantListItem,
  type AdminRestaurantStatusFilter,
} from "../restaurants/restaurant.repository.js";
import {
  ALL_ADMIN_ROLES,
  AdminDenyStatus,
  AdminRoles,
  PLATFORM_ROLES,
  type PlatformRole,
} from "./admin-roles.js";
import { AdminGuard, type AdminRequest } from "./admin.guard.js";
import { AuthError, IdentityService, parseAdminResetPasswordInput } from "./identity.service.js";

const DEFAULT_ADMIN_RESTAURANTS_LIMIT = 20;
const MAX_ADMIN_RESTAURANTS_LIMIT = 50;
const RETURN_REASON_MIN = 5;
const RETURN_REASON_MAX = 300;
const DEFAULT_ADMIN_PASSWORD_RESET_MAX = 10;
const DEFAULT_ADMIN_PASSWORD_RESET_WINDOW_SECONDS = 3600;

@ApiTags("admin")
@Controller("v1/admin")
export class AdminController {
  constructor(
    private readonly database: Database,
    private readonly audit: AuditRecorder,
    private readonly restaurants: RestaurantRepository,
    private readonly identity: IdentityService,
    @Optional() private readonly rateLimit?: RateLimitService,
  ) {}

  @Get("me")
  @UseGuards(AdminGuard)
  @AdminRoles(...ALL_ADMIN_ROLES)
  @ApiOperation({ summary: "Confirma el papel de administración de la sesión" })
  me(@Req() request: AdminRequest): { role: string } {
    if (request.adminRole === undefined || request.auth === undefined) {
      throw new NotFoundException();
    }
    return { role: request.adminRole };
  }

  @Patch("profiles/:userId")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN")
  @AdminDenyStatus(404)
  @ApiOperation({ summary: "Cambia el papel de un administrador. Solo superadmin." })
  async changeRole(
    @Param("userId") userId: string,
    @Body() body: unknown,
    @Req() request: AdminRequest,
  ): Promise<{ role: string }> {
    if (request.adminRole !== "SUPERADMIN" || request.auth === undefined) {
      throw new NotFoundException();
    }
    const role = readPlatformRole(body);
    if (role === null) {
      throw new NotFoundException();
    }
    const current = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM admin_profiles WHERE "userId" = $1`,
      [userId],
    );
    const previous = current.rows[0]?.role;
    if (previous === undefined) {
      throw new NotFoundException();
    }
    await this.database.pool.query(
      `UPDATE admin_profiles SET role = $2::"PlatformRole", "updatedAt" = now() WHERE "userId" = $1`,
      [userId, role],
    );
    await this.audit.record({
      actorId: request.auth.userId,
      actorKind: "ADMIN",
      action: "admin.role_changed",
      entityType: "admin_profile",
      entityId: userId,
      diff: { role: { from: previous, to: role } },
    });
    return { role };
  }

  @Get("restaurants")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN", "OPERATIONS")
  @ApiOperation({ summary: "Lista restaurantes por estado para revisión administrativa" })
  async listRestaurants(
    @Query("status") rawStatus?: string,
    @Query("limit") rawLimit?: string,
    @Query("cursor") rawCursor?: string,
  ): Promise<{ restaurants: AdminRestaurantListItem[]; nextCursor: string | null }> {
    const status = parseAdminRestaurantStatus(rawStatus);
    const limit = parseAdminRestaurantsLimit(rawLimit);
    const cursor = parseAdminRestaurantsCursor(rawCursor);
    const page = await this.restaurants.listForAdmin({
      status,
      limit,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    return { restaurants: page.items, nextCursor: page.nextCursor };
  }

  @Post("restaurants/:id/activate")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN", "OPERATIONS")
  @ApiOperation({ summary: "Activa un restaurante que está en revisión" })
  async activateRestaurant(
    @Param("id") restaurantId: string,
    @Req() request: AdminRequest,
  ): Promise<{ status: "ACTIVE" }> {
    if (request.auth === undefined) {
      throw new NotFoundException();
    }
    const activated = await this.restaurants.activateRestaurant(restaurantId);
    if (!activated) {
      throw new NotFoundException();
    }
    await this.audit.record({
      actorId: request.auth.userId,
      actorKind: "ADMIN",
      action: "restaurant.activated",
      entityType: "restaurant",
      entityId: restaurantId,
      diff: { status: { from: "PENDING_REVIEW", to: "ACTIVE" } },
    });
    return { status: "ACTIVE" };
  }

  @Post("restaurants/:id/return")
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN", "OPERATIONS")
  @ApiOperation({ summary: "Devuelve un restaurante en revisión a borrador con un motivo" })
  async returnRestaurant(
    @Param("id") restaurantId: string,
    @Body() body: unknown,
    @Req() request: AdminRequest,
  ): Promise<{ status: "DRAFT"; reviewNote: string }> {
    if (request.auth === undefined) {
      throw new NotFoundException();
    }
    const reason = readReturnReason(body);
    const returned = await this.restaurants.returnRestaurantToDraft({
      restaurantId,
      actorId: request.auth.userId,
      reason,
    });
    if (!returned) {
      throw new NotFoundException();
    }
    return { status: "DRAFT", reviewNote: reason };
  }

  @Post("users/reset-password")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @AdminRoles("SUPERADMIN")
  @ApiOperation({
    summary:
      "Restablece la contraseña de un usuario (solo SUPERADMIN), revoca sesiones y exige cambio al ingresar",
  })
  async resetUserPassword(
    @Body() body: unknown,
    @Req() request: AdminRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ temporaryPassword: string }> {
    response.setHeader("Cache-Control", "no-store");
    if (request.adminRole !== "SUPERADMIN" || request.auth === undefined) {
      throw new NotFoundException();
    }
    if (this.rateLimit !== undefined) {
      const limit = readPositiveInt(
        process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_MAX"],
        DEFAULT_ADMIN_PASSWORD_RESET_MAX,
      );
      const windowSeconds = readPositiveInt(
        process.env["RATE_LIMIT_ADMIN_PASSWORD_RESET_WINDOW_SECONDS"],
        DEFAULT_ADMIN_PASSWORD_RESET_WINDOW_SECONDS,
      );
      const decision = await this.rateLimit.consume(
        `rl:admin_pwd_reset:${request.auth.userId}`,
        limit,
        windowSeconds * 1000,
      );
      if (!decision.allowed) {
        response.setHeader("Retry-After", String(decision.retryAfterSeconds));
        throw new HttpException(
          { message: "Demasiados restablecimientos de contraseña. Intenta más tarde." },
          429,
        );
      }
    }
    try {
      const parsed = parseAdminResetPasswordInput(body);
      return await this.identity.resetPasswordByAdmin({
        actorId: request.auth.userId,
        email: parsed.email,
        phoneE164: parsed.phoneE164,
        reason: parsed.reason,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        throw new HttpException({ message: error.message, ...(error.details ?? {}) }, error.status);
      }
      throw error;
    }
  }
}

function readPositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseAdminRestaurantStatus(raw?: string): AdminRestaurantStatusFilter {
  if (raw === undefined || raw.trim() === "") {
    return "PENDING_REVIEW";
  }
  const trimmed = raw.trim();
  const matched = ADMIN_RESTAURANT_LIST_STATUSES.find((item) => item === trimmed);
  if (matched === undefined) {
    throw new BadRequestException("El estado debe ser PENDING_REVIEW, DRAFT o ACTIVE");
  }
  return matched;
}

function parseAdminRestaurantsLimit(raw?: string): number {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_ADMIN_RESTAURANTS_LIMIT;
  }
  if (!/^\d+$/.test(raw.trim())) {
    throw new BadRequestException("El límite debe ser un número entero entre 1 y 50");
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (parsed < 1 || parsed > MAX_ADMIN_RESTAURANTS_LIMIT) {
    throw new BadRequestException("El límite debe estar entre 1 y 50");
  }
  return parsed;
}

function parseAdminRestaurantsCursor(raw?: string) {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const decoded = decodeAdminRestaurantCursor(raw);
  if (decoded === null) {
    throw new BadRequestException("El cursor de paginación no es válido");
  }
  return decoded;
}

function readReturnReason(body: unknown): string {
  if (typeof body !== "object" || body === null || !("reason" in body)) {
    throw new BadRequestException(
      `El motivo es obligatorio y debe tener entre ${String(RETURN_REASON_MIN)} y ${String(RETURN_REASON_MAX)} caracteres`,
    );
  }
  const raw = (body as { reason?: unknown }).reason;
  if (typeof raw !== "string") {
    throw new BadRequestException(
      `El motivo es obligatorio y debe tener entre ${String(RETURN_REASON_MIN)} y ${String(RETURN_REASON_MAX)} caracteres`,
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length < RETURN_REASON_MIN || trimmed.length > RETURN_REASON_MAX) {
    throw new BadRequestException(
      `El motivo debe tener entre ${String(RETURN_REASON_MIN)} y ${String(RETURN_REASON_MAX)} caracteres`,
    );
  }
  return trimmed;
}

function readPlatformRole(body: unknown): PlatformRole | null {
  if (typeof body !== "object" || body === null || !("role" in body)) {
    return null;
  }
  const role = body.role;
  return PLATFORM_ROLES.find((item) => item === role) ?? null;
}

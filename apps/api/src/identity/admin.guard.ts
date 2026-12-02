import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Database } from "../database.js";
import {
  ADMIN_DENY_STATUS_METADATA_KEY,
  ADMIN_ROLES_METADATA_KEY,
  forbiddenAdminRole,
  hasAllowedAdminRole,
  type PlatformRole,
} from "./admin-roles.js";
import { IdentityService } from "./identity.service.js";
import {
  passwordChangeRequiredException,
  readHeaders,
  type AuthenticatedRequest,
} from "./session.guard.js";

export type AdminRequest = AuthenticatedRequest & {
  adminRole?: string;
};

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const auth = await this.identity.authenticate(readHeaders(request));
    if (auth === null) {
      throw new UnauthorizedException();
    }
    if (auth.mustChangePassword) {
      throw passwordChangeRequiredException();
    }
    request.auth = auth;
    const result = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM admin_profiles WHERE "userId" = $1`,
      [auth.userId],
    );
    const role = result.rows[0]?.role;
    if (role === undefined) {
      throw new NotFoundException();
    }
    request.adminRole = role;

    const allowedRoles = this.reflector.getAllAndOverride<readonly PlatformRole[] | undefined>(
      ADMIN_ROLES_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowedRoles === undefined || !hasAllowedAdminRole(role, allowedRoles)) {
      const denyStatus = this.reflector.getAllAndOverride<403 | 404 | undefined>(
        ADMIN_DENY_STATUS_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (denyStatus === 404) {
        throw new NotFoundException();
      }
      throw forbiddenAdminRole();
    }
    return true;
  }
}

@Injectable()
export class PlatformRolesGuard implements CanActivate {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const auth = await this.identity.authenticate(readHeaders(request));
    if (auth === null) {
      throw new UnauthorizedException();
    }
    if (auth.mustChangePassword) {
      throw passwordChangeRequiredException();
    }
    request.auth = auth;
    const result = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM admin_profiles WHERE "userId" = $1`,
      [auth.userId],
    );
    const role = result.rows[0]?.role;
    const allowedRoles = this.reflector.getAllAndOverride<readonly PlatformRole[] | undefined>(
      ADMIN_ROLES_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (
      role === undefined ||
      allowedRoles === undefined ||
      !hasAllowedAdminRole(role, allowedRoles)
    ) {
      throw forbiddenAdminRole();
    }
    request.adminRole = role;
    return true;
  }
}

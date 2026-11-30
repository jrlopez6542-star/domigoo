import { ForbiddenException, SetMetadata, type CustomDecorator } from "@nestjs/common";

export const PLATFORM_ROLES = ["SUPERADMIN", "REVIEWER", "OPERATIONS", "SECURITY"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const ALL_ADMIN_ROLES: readonly PlatformRole[] = PLATFORM_ROLES;

export const ADMIN_ROLES_METADATA_KEY = "domigoo:admin_roles";
export const ADMIN_DENY_STATUS_METADATA_KEY = "domigoo:admin_deny_status";

export const ADMIN_ROLE_FORBIDDEN_CODE = "ADMIN_ROLE_FORBIDDEN";
export const ADMIN_ROLE_FORBIDDEN_MESSAGE = "No tienes permisos para realizar esta acción";

export function AdminRoles(...roles: PlatformRole[]): CustomDecorator {
  return SetMetadata(ADMIN_ROLES_METADATA_KEY, roles);
}

export function AdminDenyStatus(status: 403 | 404): CustomDecorator {
  return SetMetadata(ADMIN_DENY_STATUS_METADATA_KEY, status);
}

export function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === "string" && PLATFORM_ROLES.some((role) => role === value);
}

export function hasAllowedAdminRole(
  role: string | undefined,
  allowed: readonly PlatformRole[],
): boolean {
  return role !== undefined && allowed.some((item) => item === role);
}

export function forbiddenAdminRole(): ForbiddenException {
  return new ForbiddenException({
    code: ADMIN_ROLE_FORBIDDEN_CODE,
    message: ADMIN_ROLE_FORBIDDEN_MESSAGE,
  });
}

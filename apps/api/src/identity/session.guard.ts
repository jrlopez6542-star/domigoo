import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";
import { IdentityService } from "./identity.service.js";

export const PASSWORD_CHANGE_REQUIRED_CODE = "PASSWORD_CHANGE_REQUIRED";
export const PASSWORD_CHANGE_REQUIRED_MESSAGE = "Debes cambiar tu contraseña";

export function passwordChangeRequiredException(): ForbiddenException {
  return new ForbiddenException({
    code: PASSWORD_CHANGE_REQUIRED_CODE,
    message: PASSWORD_CHANGE_REQUIRED_MESSAGE,
  });
}

export function isPasswordChangeExemptRequest(request: {
  method?: string;
  path?: string;
  url?: string;
}): boolean {
  const method = (request.method ?? "").trim().toUpperCase();
  const rawPath = (request.path || request.url || "").split(/[?#]/, 1)[0] ?? "";
  const normalized = rawPath
    .replace(/\/{2,}/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (method === "GET" && normalized === "/v1/auth/me") {
    return true;
  }
  if (
    method === "POST" &&
    (normalized === "/v1/auth/logout" || normalized === "/v1/auth/change-password")
  ) {
    return true;
  }
  return false;
}

export type RequestAuth = {
  userId: string;
  sessionId: string;
  mustChangePassword?: boolean;
};

export type AuthenticatedRequest = Request & {
  auth?: RequestAuth;
};

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly identity: IdentityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = await this.identity.authenticate(readHeaders(request));
    if (auth === null) {
      throw new UnauthorizedException();
    }
    if (auth.mustChangePassword && !isPasswordChangeExemptRequest(request)) {
      throw passwordChangeRequiredException();
    }
    request.auth = auth;
    return true;
  }
}

export function readHeaders(request: Request): { cookie?: string; authorization?: string } {
  const cookie = one(request.headers.cookie);
  const authorization = one(request.headers.authorization);
  return {
    ...(cookie === undefined ? {} : { cookie }),
    ...(authorization === undefined ? {} : { authorization }),
  };
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

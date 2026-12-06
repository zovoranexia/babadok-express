import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { StaffService, type StaffIdentity, type StaffRole } from "./staff.service";

const ROLES_KEY = "staff_roles";
/** Restrict a handler to these roles (SUPER_ADMIN is always allowed). Omit to allow any signed-in staff member. */
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

export interface StaffRequest extends Request {
  staff?: StaffIdentity;
}

/** Current staff identity, as set by the guard. */
export const CurrentStaff = createParamDecorator((_d: unknown, ctx: ExecutionContext): StaffIdentity => ctx.switchToHttp().getRequest<StaffRequest>().staff!);
export const ClientIp = createParamDecorator((_d: unknown, ctx: ExecutionContext): string => {
  const r = ctx.switchToHttp().getRequest<Request>();
  return r.ip ?? r.socket.remoteAddress ?? "unknown";
});

@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    private readonly staff: StaffService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<StaffRequest>();
    const header = req.headers.authorization;
    const identity = await this.staff.verify(header?.startsWith("Bearer ") ? header.slice(7) : undefined);
    if (!identity) throw new UnauthorizedException({ code: "UNAUTHENTICATED" });

    const allowed = this.reflector.getAllAndOverride<StaffRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (allowed && allowed.length > 0 && identity.role !== "SUPER_ADMIN" && !allowed.includes(identity.role)) throw new ForbiddenException({ code: "FORBIDDEN", role: identity.role });

    req.staff = identity;
    return true;
  }
}

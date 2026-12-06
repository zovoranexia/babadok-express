import { BadRequestException, Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { AuditService } from "./audit.service";
import { ClientIp, CurrentStaff, StaffGuard } from "./auth.guard";
import { StaffService, type StaffIdentity } from "./staff.service";

const loginSchema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) });

@Controller("auth")
export class AuthController {
  constructor(
    private readonly staff: StaffService,
    private readonly audit: AuditService,
  ) {}

  @Post("login")
  async login(@Body() body: unknown, @ClientIp() ip: string) {
    const p = loginSchema.safeParse(body);
    if (!p.success) throw new BadRequestException({ code: "INVALID_REQUEST" });
    try {
      const res = await this.staff.login(p.data.email, p.data.password, ip);
      await this.audit.log(res.staff, "auth.login", "staff", res.staff.id, {}, ip);
      return res;
    } catch (e) {
      await this.audit.log(null, "auth.login_failed", "staff", undefined, { email: p.data.email.toLowerCase() }, ip);
      throw e;
    }
  }

  @Get("me")
  @UseGuards(StaffGuard)
  me(@CurrentStaff() staff: StaffIdentity) {
    return staff;
  }
}

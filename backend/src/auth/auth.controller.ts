import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Put, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { IsString, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { Public } from './jwt.guard';
import { NoSite } from '../tenant/tenant.module';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() username!: string;
  @IsString() @MinLength(8) password!: string;
}

class MfaCodeDto {
  @IsString() code!: string;
}

class MfaVerifyDto {
  @IsString() mfaToken!: string;
  @IsString() code!: string;
}

class PasswordDto {
  @IsString() @MinLength(8) current!: string;
  @IsString() @MinLength(12) next!: string;
}

const REFRESH_COOKIE = 'sentinel_refresh';

// Plain-HTTP deployments (local testing, direct container access) cannot
// store `Secure` cookies, so the flag is environment-driven: enable it
// wherever the API is served over TLS. SameSite=Strict always stays on.
function cookieSecure(): boolean {
  return process.env.AUTH_COOKIE_SECURE === 'true';
}

// The SPA reaches the API at /sentinel-api/auth/* while Traefik exposes the
// same API at /api/v1/auth/*; only `Path=/` matches both, so the refresh
// cookie survives whichever prefix the client used.
const REFRESH_COOKIE_PATH = '/';

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: cookieSecure(),
    maxAge: 7 * 24 * 3600 * 1000,
    path: REFRESH_COOKIE_PATH,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, sameSite: 'strict', secure: cookieSecure(), path: REFRESH_COOKIE_PATH });
}

@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  // Strict 5/min/IP on login (07-security.md §4) — overrides the global 100/min.
  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const user = await this.auth.validateUser(dto.username, dto.password);
      this.audit.record('login.success', 'user', user.id);
      void req;
      const enforce = await this.auth.mfaEnforced();
      if (enforce && user.mfaEnabled) return { mfaRequired: true, mfaToken: this.auth.signMfa(user.id) };
      // MFA is mandatory while the global policy is on (07-security.md §2.6):
      // password-valid but unenrolled users must enroll before any token is
      // issued. Turning the policy off in Settings skips both steps.
      if (enforce) {
        const setup = await this.auth.beginMfa(user.id, user.username);
        return { mfaSetupRequired: true, mfaToken: this.auth.signMfa(user.id), ...setup };
      }
      setRefreshCookie(res, await this.auth.issueRefresh(user.id));
      return { accessToken: this.auth.signAccess(user.id, user.username) };
    } catch {
      this.audit.record('login.failure', 'user', undefined);
      throw new UnauthorizedException('invalid credentials');
    }
  }

  /**
   * Single sign-on: the browser already authenticated with Frigate on this
   * origin, so exchange that session for a Sentinel token instead of asking
   * for a second password. MFA still applies to the mapped Sentinel user.
   */
  @Public()
  @Post('frigate')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async frigateLogin(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const profile = await this.auth.frigateProfile(req.headers.cookie ?? '');
    if (!profile) throw new UnauthorizedException('no frigate session');

    const user = await this.auth.ensureFrigateUser(profile.username, profile.role);
    this.audit.record('login.frigate', 'user', user.id);

    const enforce = await this.auth.mfaEnforced();
    if (enforce && user.mfaEnabled) return { mfaRequired: true, mfaToken: this.auth.signMfa(user.id) };
    if (enforce) {
      const setup = await this.auth.beginMfa(user.id, user.username);
      return { mfaSetupRequired: true, mfaToken: this.auth.signMfa(user.id), ...setup };
    }
    setRefreshCookie(res, await this.auth.issueRefresh(user.id));
    return { accessToken: this.auth.signAccess(user.id, user.username) };
  }

  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async mfaVerify(@Body() dto: MfaVerifyDto, @Res({ passthrough: true }) res: Response) {
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string }>(dto.mfaToken);
      if (payload.typ !== 'mfa') throw new Error('not an mfa token');
      const ok = await this.auth.verifyMfa(payload.sub, dto.code);
      if (!ok) throw new Error('bad code');
      this.audit.record('login.mfa', 'user', payload.sub);
      setRefreshCookie(res, await this.auth.issueRefresh(payload.sub));
      return { accessToken: this.auth.signAccess(payload.sub, '') };
    } catch {
      this.audit.record('login.mfa.failure', 'user', undefined);
      throw new UnauthorizedException('invalid mfa code');
    }
  }

  // JwtAuthGuard verified the signature; decode extracts sub/username for MFA enrollment.
  private subject(req: Request): { sub: string; username: string } {
    const [, token] = (req.headers.authorization ?? '').split(' ');
    const payload = (token ? this.jwt.decode(token) : null) as { sub?: string; username?: string } | null;
    if (!payload?.sub) throw new UnauthorizedException('missing subject');
    return { sub: payload.sub, username: payload.username ?? 'user' };
  }

  /**
   * Enrollment-time subject: a full access token, or the short-lived mfa
   * token issued at login when enforcement caught an unenrolled user.
   * Disable stays access-only — there is nothing to verify against otherwise.
   */
  private async enrollmentSubject(req: Request, mfaToken?: string): Promise<{ sub: string; username: string }> {
    if (mfaToken) {
      try {
        const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string }>(mfaToken);
        if (payload.typ !== 'mfa' || !payload.sub) throw new Error('not an mfa token');
        return { sub: payload.sub, username: 'user' };
      } catch {
        throw new UnauthorizedException('invalid mfa token');
      }
    }
    return this.subject(req);
  }

  @Get('mfa/status')
  @NoSite()
  @HttpCode(200)
  async mfaStatus(@Req() req: Request) {
    const { sub } = this.subject(req);
    return this.auth.mfaStatus(sub);
  }

  // Global MFA policy, toggled from Settings → System → Authentication.
  // NoSite: the policy is system-wide, not scoped to the selected site.
  @Get('mfa/config')
  @NoSite()
  @HttpCode(200)
  async mfaConfig(@Req() req: Request) {
    await this.assertAdmin(req);
    return { enforce: await this.auth.mfaEnforced() };
  }

  @Put('mfa/config')
  @NoSite()
  @HttpCode(200)
  async setMfaConfig(@Req() req: Request, @Body() dto: { enforce: boolean }) {
    await this.assertAdmin(req);
    const enforce = await this.auth.setMfaEnforced(!!dto.enforce);
    this.audit.record(enforce ? 'mfa.policy.enable' : 'mfa.policy.disable', 'system', undefined);
    return { enforce };
  }

  private async assertAdmin(req: Request): Promise<void> {
    const { sub } = this.subject(req);
    if (!(await this.auth.isAdmin(sub))) throw new ForbiddenException('admin only');
  }

  @Public()
  @Post('mfa/setup')
  @NoSite()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async mfaSetup(@Req() req: Request, @Body() dto: { mfaToken?: string }) {
    const { sub, username } = await this.enrollmentSubject(req, dto?.mfaToken);
    return this.auth.beginMfa(sub, username);
  }

  @Public()
  @Post('mfa/enable')
  @NoSite()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async mfaEnable(@Req() req: Request, @Body() dto: MfaCodeDto & { mfaToken?: string }) {
    const { sub } = await this.enrollmentSubject(req, dto?.mfaToken);
    if (!(await this.auth.setMfa(sub, dto.code, true))) throw new UnauthorizedException('invalid mfa code');
    this.audit.record('mfa.enable', 'user', sub);
    return { mfaEnabled: true };
  }

  @Post('mfa/disable')
  @NoSite()
  @HttpCode(200)
  async mfaDisable(@Req() req: Request, @Body() dto: MfaCodeDto) {
    const { sub } = this.subject(req);
    if (!(await this.auth.setMfa(sub, dto.code, false))) throw new UnauthorizedException('invalid mfa code');
    this.audit.record('mfa.disable', 'user', sub);
    return { mfaEnabled: false };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw new UnauthorizedException('missing refresh token');
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string; jti?: string }>(token);
      if (payload.typ !== 'refresh') throw new Error('not a refresh token');
      const rotated = await this.auth.rotateRefresh(payload.jti, payload.sub);
      setRefreshCookie(res, rotated);
      return { accessToken: this.auth.signAccess(payload.sub, '') };
    } catch {
      throw new UnauthorizedException('invalid refresh token');
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (token) {
      try {
        const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string; jti?: string }>(token);
        await this.auth.revokeRefresh(payload.jti, payload.sub);
        this.audit.record('logout', 'user', payload.sub);
      } catch {
        this.audit.record('logout', 'user', undefined);
      }
    }
    clearRefreshCookie(res);
    return { ok: true };
  }

  @Post('password')
  @NoSite()
  @HttpCode(200)
  async password(@Req() req: Request, @Body() dto: PasswordDto) {
    const { sub } = this.subject(req);
    await this.auth.changePassword(sub, dto.current, dto.next);
    this.audit.record('password.change', 'user', sub);
    return { ok: true };
  }
}

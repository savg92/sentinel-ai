import { Body, Controller, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { IsString, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { Public } from './jwt.guard';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() username!: string;
  @IsString() @MinLength(8) password!: string;
}

const REFRESH_COOKIE = 'sentinel_refresh';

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
      res.cookie(REFRESH_COOKIE, this.auth.signRefresh(user.id), {
        httpOnly: true,
        sameSite: 'strict',
        secure: true,
        maxAge: 7 * 24 * 3600 * 1000,
        path: '/api/v1/auth',
      });
      return { accessToken: this.auth.signAccess(user.id, user.username) };
    } catch {
      this.audit.record('login.failure', 'user', undefined);
      throw new UnauthorizedException('invalid credentials');
    }
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw new UnauthorizedException('missing refresh token');
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; typ?: string }>(token);
      if (payload.typ !== 'refresh') throw new Error('not a refresh token');
      return { accessToken: this.auth.signAccess(payload.sub, '') };
    } catch {
      throw new UnauthorizedException('invalid refresh token');
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Res({ passthrough: true }) res: Response) {
    this.audit.record('logout', 'user', undefined);
    res.clearCookie(REFRESH_COOKIE, { httpOnly: true, sameSite: 'strict', secure: true, path: '/api/v1/auth' });
    return { ok: true };
  }
}

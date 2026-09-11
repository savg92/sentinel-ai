import { Body, Controller, Post, Res, HttpCode, UseGuards } from '@nestjs/common';
import { ThrottlerGuard, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { IsString, MinLength } from 'class-validator';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() username!: string;
  @IsString() @MinLength(8) password!: string;
}

@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // Strict 5/min/IP on login (07-security.md §4) — overrides the global 100/min.
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    // TODO(M0): look up users table via TypeORM; single-admin stub until migration runs.
    void dto;
    this.auth.assertCredentials(false);
    return { unreachable: true };
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh() {
    return { accessToken: '' };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('sentinel_refresh', { httpOnly: true, sameSite: 'strict', secure: true });
    return { ok: true };
  }
}

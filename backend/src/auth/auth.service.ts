import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';

// Argon2id per 07-security.md §2.1: m=64MB, t=3, p=4.
export const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 } as const;

@Injectable()
export class AuthService {
  constructor(private readonly jwt: JwtService) {}

  async hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON_OPTS);
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  signAccess(sub: string, username: string): string {
    return this.jwt.sign({ sub, username }, { expiresIn: '15m', algorithm: 'RS256' });
  }

  signRefresh(sub: string): string {
    // 7-day refresh; stored as HttpOnly SameSite=Strict cookie (07-security.md §2.2).
    return this.jwt.sign({ sub, typ: 'refresh' }, { expiresIn: '7d', algorithm: 'RS256' });
  }

  assertCredentials(ok: boolean): void {
    if (!ok) throw new UnauthorizedException('invalid credentials');
  }
}

import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';

// Argon2id per 07-security.md §2.1: m=64MB, t=3, p=4.
export const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 } as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly jwt: JwtService,
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
  ) {}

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

  /** Returns the user on valid credentials, else throws 401 (audited by the controller). */
  async validateUser(username: string, password: string): Promise<{ id: string; username: string }> {
    const user = this.prisma ? await this.prisma.user.findUnique({ where: { username } }) : null;
    if (user && (await this.verify(user.passwordHash, password))) return { id: user.id, username: user.username };
    throw new UnauthorizedException('invalid credentials');
  }

  signAccess(sub: string, username: string): string {
    return this.jwt.sign({ sub, username }, { expiresIn: '15m', algorithm: 'RS256' });
  }

  signRefresh(sub: string): string {
    // 7-day refresh; stored as HttpOnly SameSite=Strict cookie (07-security.md §2.2).
    return this.jwt.sign({ sub, typ: 'refresh' }, { expiresIn: '7d', algorithm: 'RS256' });
  }
}

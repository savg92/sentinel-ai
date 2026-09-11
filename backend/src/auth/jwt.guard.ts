import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as fs from 'fs';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

function publicKey(): string {
  const file = process.env.JWT_PUBLIC_KEY_FILE;
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  return process.env.JWT_PUBLIC_KEY ?? 'dev-only-key';
}

/** Global JWT guard (07-security.md §2.2): every route requires a valid
 *  RS256 access token unless marked @Public() (login/refresh only). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const header = req.headers.authorization ?? '';
    const [, token] = header.split(' ');
    if (!token) throw new UnauthorizedException('missing bearer token');
    try {
      await this.jwt.verifyAsync(token, {
        publicKey: publicKey(),
        algorithms: ['RS256'],
      });
      return true;
    } catch {
      throw new UnauthorizedException('invalid or expired token');
    }
  }
}

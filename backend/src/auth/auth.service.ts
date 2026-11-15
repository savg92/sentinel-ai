import { Inject, Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { request as httpsRequest } from 'https';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';

// Argon2id per 07-security.md §2.1: m=64MB, t=3, p=4.
export const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 } as const;

const TOTP_STEP = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;

/** Reuse grace window: concurrent retries of a rotated parent follow the
 *  chain instead of tripping theft response. Real theft replays land here
 *  far later and still kill the family. */
const REUSE_WINDOW_MS = 30_000;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const code = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

/** RFC 6238 TOTP verify with ±1 step clock window and constant-time compare. */
export function verifyTotp(secretB32: string, code: string, atMs: number = Date.now()): boolean {
  let secret: Buffer;
  try {
    secret = base32Decode(secretB32);
  } catch {
    return false;
  }
  const counter = Math.floor(atMs / 1000 / TOTP_STEP);
  for (let d = -TOTP_WINDOW; d <= TOTP_WINDOW; d += 1) {
    if (counter + d < 0) continue;
    const expected = hotp(secret, counter + d);
    const a = Buffer.from(expected);
    const b = Buffer.from(code);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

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
  async validateUser(username: string, password: string): Promise<{ id: string; username: string; mfaEnabled: boolean }> {
    const user = this.prisma ? await this.prisma.user.findUnique({ where: { username } }) : null;
    if (user && (await this.verify(user.passwordHash, password))) {
      return { id: user.id, username: user.username, mfaEnabled: user.mfaEnabled ?? false };
    }
    throw new UnauthorizedException('invalid credentials');
  }

  /** MFA setup step 1: mint a secret and store it unenforced until verified. */
  async beginMfa(userId: string, username: string): Promise<{ secret: string; otpauthUrl: string }> {
    if (!this.prisma) throw new UnauthorizedException('mfa requires Postgres');
    const secret = base32Encode(randomBytes(20));
    await this.prisma.user.update({ where: { id: userId }, data: { mfaSecret: secret, mfaEnabled: false } });
    const label = encodeURIComponent(`SentinelAI:${username}`);
    return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=SentinelAI&digits=6&period=30` };
  }

  /** MFA setup step 2 / disable: a valid code flips enforcement. */
  async setMfa(userId: string, code: string, enabled: boolean): Promise<boolean> {
    if (!this.prisma) throw new UnauthorizedException('mfa requires Postgres');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaSecret || !verifyTotp(user.mfaSecret, code)) return false;
    await this.prisma.user.update({ where: { id: userId }, data: enabled ? { mfaEnabled: true } : { mfaEnabled: false, mfaSecret: null } });
    return true;
  }

  async verifyMfa(userId: string, code: string): Promise<boolean> {
    if (!this.prisma) return false;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaEnabled || !user.mfaSecret) return false;
    return verifyTotp(user.mfaSecret, code);
  }

  async mfaStatus(userId: string): Promise<{ mfaEnabled: boolean }> {
    if (!this.prisma) return { mfaEnabled: false };
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return { mfaEnabled: user?.mfaEnabled ?? false };
  }

  /**
   * Global MFA policy. DB wins over the compose default so admins can flip it
   * from Settings without a restart; MFA_ENFORCE=false remains the safe
   * bootstrap default when the settings table is unreachable.
   */
  async mfaEnforced(): Promise<boolean> {
    const fallback = process.env.MFA_ENFORCE !== 'false';
    if (!this.prisma) return fallback;
    try {
      const row = await this.prisma.setting.findUnique({ where: { key: 'mfa.enforce' } });
      return row ? row.value !== 'false' : fallback;
    } catch {
      return fallback;
    }
  }

  async setMfaEnforced(enabled: boolean): Promise<boolean> {
    if (!this.prisma) throw new ServiceUnavailableException('settings require Postgres');
    const value = enabled ? 'true' : 'false';
    await this.prisma.setting.upsert({
      where: { key: 'mfa.enforce' },
      update: { value },
      create: { key: 'mfa.enforce', value },
    });
    return enabled;
  }

  /** Sentinel admin check for NoSite system endpoints (roster, MFA policy). */
  async isAdmin(userId: string): Promise<boolean> {
    if (!this.prisma) return true;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    return user?.role === 'admin';
  }

  /**
   * Validate a Frigate session cookie against Frigate's authenticated port and
   * return its identity. Frigate is the single identity provider for the
   * combined UI: the browser already holds `frigate_token` on the shared
   * origin, so Sentinel never has to ask for a second password.
   *
   * The internal URL uses Frigate's self-signed cert, hence
   * `rejectUnauthorized: false` — this call never leaves the Docker network.
   */
  frigateProfile(cookie: string): Promise<{ username: string; role: string } | null> {
    if (!cookie) return Promise.resolve(null);
    const base = process.env.FRIGATE_INTERNAL_URL ?? 'https://frigate:8971';
    let url: URL;
    try {
      url = new URL('/api/profile', base);
    } catch {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const req = httpsRequest(
        {
          hostname: url.hostname,
          port: url.port || 443,
          path: url.pathname,
          method: 'GET',
          headers: { Cookie: cookie, Accept: 'application/json' },
          rejectUnauthorized: false,
          timeout: 4000,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            resolve(null);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (body.length < 64_000) body += chunk;
          });
          res.on('end', () => {
            try {
              const profile = JSON.parse(body) as { username?: string; role?: string };
              if (!profile.username || profile.username === 'anonymous') {
                resolve(null);
                return;
              }
              resolve({ username: profile.username, role: profile.role ?? 'viewer' });
            } catch {
              resolve(null);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(null));
      req.end();
    });
  }

  /**
   * Map a Frigate identity to a Sentinel user. Existing users (matched by
   * username) are reused unchanged. New identities are only provisioned when
   * Frigate says they are admins, so a lower-privileged Frigate account can
   * never mint a Sentinel admin by accident.
   */
  async ensureFrigateUser(username: string, role: string) {
    if (!this.prisma) throw new UnauthorizedException('frigate sso requires Postgres');
    const existing = await this.prisma.user.findUnique({ where: { username } });
    if (existing) return existing;
    if (role !== 'admin') throw new UnauthorizedException('frigate user is not a Sentinel admin');

    // Unusable password: this account is only reachable through Frigate SSO.
    const passwordHash = await this.hash(randomBytes(32).toString('hex'));
    const user = await this.prisma.user.create({
      data: { username, passwordHash, role: 'admin' },
    });
    const sites = await this.prisma.site.findMany({ select: { id: true } });
    if (sites.length) {
      await this.prisma.membership.createMany({
        data: sites.map((site) => ({ userId: user.id, siteId: site.id, rbacRole: 'Owner' })),
        skipDuplicates: true,
      });
    }
    return user;
  }

  signMfa(sub: string): string {
    return this.jwt.sign({ sub, typ: 'mfa' }, { expiresIn: '5m', algorithm: 'RS256' });
  }

  signAccess(sub: string, username: string): string {
    return this.jwt.sign({ sub, username }, { expiresIn: '15m', algorithm: 'RS256' });
  }

  signRefresh(sub: string): string {
    // Legacy single-shot form kept for callers without a session store.
    return this.jwt.sign({ sub, typ: 'refresh' }, { expiresIn: '7d', algorithm: 'RS256' });
  }

  /** Mint a tracked refresh session (rotation family of one). */
  async issueRefresh(userId: string): Promise<string> {
    if (!this.prisma) return this.signRefresh(userId);
    const session = await this.prisma.refreshSession.create({
      data: { userId, expiresAt: new Date(Date.now() + 7 * 86400_000) },
    });
    return this.jwt.sign({ sub: userId, typ: 'refresh', jti: session.id }, { expiresIn: '7d', algorithm: 'RS256' });
  }

  /**
   * Rotate a refresh token: the presented session is revoked and a fresh one
   * minted, linked via replacedBy. A revoked session presented within the
   * reuse window follows the chain forward instead of tripping theft
   * response — this is the concurrent-retry case (two tabs, racing mounts),
   * not an attack. Reuse past the window, or off-chain entirely, revokes
   * the whole family and fails closed.
   */
  async rotateRefresh(jti: string | undefined, sub: string): Promise<string> {
    if (!this.prisma || !jti) return this.signRefresh(sub);
    const session = await this.prisma.refreshSession.findUnique({ where: { id: jti } });
    if (!session || session.userId !== sub || session.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('invalid refresh token');
    }
    if (session.revokedAt) {
      const ageMs = Date.now() - session.revokedAt.getTime();
      if (ageMs < REUSE_WINDOW_MS && session.replacedBy) {
        const tip = await this.followChain(session.replacedBy, sub);
        if (tip) return this.rotateFrom(tip, sub);
      }
      await this.prisma.refreshSession.updateMany({ where: { userId: sub, revokedAt: null }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('invalid refresh token');
    }
    return this.rotateFrom(session.id, sub);
  }

  /** Walk replacedBy links to the live tip of the chain, if it is still ours. */
  private async followChain(replacedBy: string, sub: string): Promise<string | null> {
    if (!this.prisma) return null;
    interface ChainRow {
      id: string;
      userId: string;
      expiresAt: Date;
      revokedAt: Date | null;
      replacedBy: string | null;
    }
    let id: string | null = replacedBy;
    for (let hops = 0; hops < 8 && id !== null; hops += 1) {
      const current: string = id;
      const row: ChainRow | null = await this.prisma.refreshSession.findUnique({ where: { id: current } });
      if (!row || row.userId !== sub || row.expiresAt.getTime() < Date.now()) return null;
      if (!row.revokedAt) return row.id;
      id = row.replacedBy;
    }
    return null;
  }

  /** Revoke one live session and mint its replacement, linking the chain. */
  private async rotateFrom(sessionId: string, sub: string): Promise<string> {
    if (!this.prisma) throw new UnauthorizedException('invalid refresh token');
    const child = await this.prisma.refreshSession.create({
      data: { userId: sub, expiresAt: new Date(Date.now() + 7 * 86400_000) },
    });
    await this.prisma.refreshSession.update({ where: { id: sessionId }, data: { revokedAt: new Date(), replacedBy: child.id } });
    return this.jwt.sign({ sub, typ: 'refresh', jti: child.id }, { expiresIn: '7d', algorithm: 'RS256' });
  }

  async revokeRefresh(jti: string | undefined, sub: string): Promise<void> {
    if (!this.prisma || !jti) return;
    await this.prisma.refreshSession.updateMany({ where: { id: jti, userId: sub, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllSessions(userId: string): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Password rotation: verifies the current secret, hashes the next, revokes every session. */
  async changePassword(userId: string, current: string, next: string): Promise<void> {
    if (!this.prisma) throw new UnauthorizedException('password change requires Postgres');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await this.verify(user.passwordHash, current))) throw new UnauthorizedException('invalid credentials');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await this.hash(next) } });
    await this.revokeAllSessions(userId);
  }
}

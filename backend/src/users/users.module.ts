import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Inject, Module, Optional, Param, Post, Put, Req } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { isUuid } from '../common/uuid';
import { SiteId } from '../tenant/site-id';
import { NoSite, RequireCapability, ROLE_CAPABILITIES, siteForbidden } from '../tenant/tenant.module';

const RBAC_ROLES = Object.keys(ROLE_CAPABILITIES);

@Injectable()
export class UsersService {
  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    @Optional() private readonly auth?: AuthService,
  ) {}

  private requireDb() {
    if (!this.prisma) throw new Error('user management requires Postgres');
    return this.prisma;
  }

  /** Create a login-capable user (FR-MT-01); memberships are granted separately. */
  async create(username: string, password: string) {
    const prisma = this.requireDb();
    if (!this.auth) throw new Error('user creation requires auth service');
    const exists = await prisma.user.findUnique({ where: { username } });
    if (exists) throw new BadRequestException('username taken');
    const user = await prisma.user.create({
      data: { username, passwordHash: await this.auth.hash(password), role: 'admin' },
    });
    return { id: user.id, username: user.username, mfaEnabled: false, createdAt: user.createdAt.toISOString(), memberships: [] };
  }

  /** Roster with per-site memberships; password hashes never leave this service. */
  async list() {
    const prisma = this.requireDb();
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
    const memberships = await prisma.membership.findMany();
    return users.map((u) => ({
      id: u.id,
      username: u.username,
      mfaEnabled: u.mfaEnabled ?? false,
      createdAt: u.createdAt.toISOString(),
      memberships: memberships.filter((m) => m.userId === u.id).map((m) => ({ siteId: m.siteId, rbacRole: m.rbacRole })),
    }));
  }

  async remove(id: string) {
    if (!isUuid(id)) return { id, deleted: false };
    const prisma = this.requireDb();
    await prisma.membership.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } }).catch(() => null);
    return { id, deleted: true };
  }

  async resetMfa(id: string) {
    if (!isUuid(id)) return { id, mfaEnabled: false };
    const prisma = this.requireDb();
    await prisma.user.update({ where: { id }, data: { mfaEnabled: false, mfaSecret: null } }).catch(() => null);
    return { id, mfaEnabled: false };
  }

  /** Minimal roster for the native Users page: status only, no memberships. */
  async roster() {
    const prisma = this.requireDb();
    const users = await prisma.user.findMany({
      select: { id: true, username: true, mfaEnabled: true },
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => ({ id: u.id, username: u.username, mfaEnabled: u.mfaEnabled ?? false }));
  }

  /** Reset by username so Frigate's user list can act without Sentinel ids. */
  async resetMfaByUsername(username: string) {
    const prisma = this.requireDb();
    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) return { username, reset: false, reason: 'no sentinel account' };
    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null } });
    return { username, reset: true };
  }

  async setMemberRole(userId: string, siteId: string, rbacRole: string) {
    if (!isUuid(userId) || !isUuid(siteId)) throw new BadRequestException('userId and siteId must be UUIDs');
    if (!RBAC_ROLES.includes(rbacRole)) throw new BadRequestException(`unknown RBAC role: ${rbacRole}`);
    const prisma = this.requireDb();
    return prisma.membership.upsert({
      where: { userId_siteId: { userId, siteId } },
      update: { rbacRole },
      create: { userId, siteId, rbacRole },
    });
  }

  async removeMember(userId: string, siteId: string) {
    if (!isUuid(userId) || !isUuid(siteId)) throw new BadRequestException('userId and siteId must be UUIDs');
    const prisma = this.requireDb();
    await prisma.membership.delete({ where: { userId_siteId: { userId, siteId } } }).catch(() => null);
    return { userId, siteId, deleted: true };
  }
}

class MemberRoleDto {
  @IsString() rbacRole!: string;
}

class CreateUserDto {
  @IsString() username!: string;
  @IsString() @MinLength(8) password!: string;
}

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private async assertAdmin(req: { userId?: string }): Promise<void> {
    if (!req.userId || !(await this.auth.isAdmin(req.userId))) {
      throw new ForbiddenException('admin only');
    }
  }

  @Get()
  @RequireCapability('users.manage')
  list() {
    return this.users.list();
  }

  // NoSite: the native Users page is not scoped to the selected site, and
  // this exposes status only (no memberships or hashes).
  @Get('roster')
  @NoSite()
  async roster(@Req() req: { userId?: string }) {
    await this.assertAdmin(req);
    return this.users.roster();
  }

  @Post('by-username/:username/reset-mfa')
  @NoSite()
  async resetMfaByUsername(@Req() req: { userId?: string }, @Param('username') username: string) {
    await this.assertAdmin(req);
    const res = await this.users.resetMfaByUsername(username);
    this.audit.record('mfa.reset', 'user', undefined);
    return res;
  }

  @Post()
  @RequireCapability('users.manage')
  async create(@SiteId() siteId: string, @Body() dto: CreateUserDto) {
    const user = await this.users.create(dto.username, dto.password);
    this.audit.record('user.create', 'user', undefined, siteId);
    return user;
  }

  @Delete(':id')
  @RequireCapability('users.manage')
  async remove(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.users.remove(id);
    this.audit.record('user.delete', 'user', undefined, siteId);
    return res;
  }

  @Post(':id/reset-mfa')
  @RequireCapability('users.manage')
  async resetMfa(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.users.resetMfa(id);
    this.audit.record('mfa.reset', 'user', undefined, siteId);
    return res;
  }

  @Put('sites/:siteId/members/:userId')
  @RequireCapability('users.manage')
  async setRole(@SiteId() siteId: string, @Param('siteId') memberSite: string, @Param('userId') userId: string, @Body() dto: MemberRoleDto) {
    if (memberSite !== siteId) siteForbidden();
    const res = await this.users.setMemberRole(userId, memberSite, dto.rbacRole);
    this.audit.record('membership.role', 'membership', undefined, siteId);
    return res;
  }

  @Delete('sites/:siteId/members/:userId')
  @RequireCapability('users.manage')
  async removeMember(@SiteId() siteId: string, @Param('siteId') memberSite: string, @Param('userId') userId: string) {
    if (memberSite !== siteId) siteForbidden();
    const res = await this.users.removeMember(userId, memberSite);
    this.audit.record('membership.remove', 'membership', undefined, siteId);
    return res;
  }
}

@Module({ imports: [DbModule, AuditModule, AuthModule], controllers: [UsersController], providers: [UsersService], exports: [UsersService] })
export class UsersModule {}

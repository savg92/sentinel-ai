import { BadRequestException, CanActivate, Controller, ExecutionContext, Get, HttpException, HttpStatus, Inject, Injectable, Module, NestInterceptor, Optional, Post, Body, CallHandler, SetMetadata } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Observable, from } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IsOptional, IsString } from 'class-validator';
import { isUuid } from '../common/uuid';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { PRISMA_SYSTEM } from '../db/db.module';
import { txStore } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { IS_PUBLIC_KEY } from '../auth/jwt.guard';

export const REQUIRE_CAPABILITY_KEY = 'requireCapability';
/** Require one of these capabilities (any-of). Absence of metadata = membership only. */
export const RequireCapability = (...capabilities: string[]) => SetMetadata(REQUIRE_CAPABILITY_KEY, capabilities);

export const NO_SITE_KEY = 'noSite';
/** Skip the X-Site-ID check (system/health endpoints readable with auth alone). */
export const NoSite = () => SetMetadata(NO_SITE_KEY, true);

export interface TenantContext {
  siteId: string;
  userId: string;
  role: string;
}

/** Fallback matrix when the permissions table is unreachable (mirrors 07-security.md §2.4). */
export const ROLE_CAPABILITIES: Record<string, string[]> = {
  Owner: ['users.manage', 'cameras.manage', 'cameras.read', 'zones.manage', 'rules.manage', 'channels.manage', 'faces.manage', 'audit.read', 'secrets.manage', 'events.read'],
  'Site-Admin': ['cameras.manage', 'cameras.read', 'zones.manage', 'rules.manage', 'channels.manage', 'faces.manage', 'audit.read', 'events.read'],
  Operator: ['cameras.read', 'events.read', 'audit.read'],
  Viewer: ['cameras.read', 'events.read', 'audit.read'],
};

export const DEFAULT_SITE_ID = '00000000-0000-0000-0000-000000000001';

export function siteForbidden(): never {
  // 06-api-spec §1.0: cross-scope access is 403 site_forbidden, never 404 masking.
  throw new HttpException({ error: 'site_forbidden' }, HttpStatus.FORBIDDEN);
}

@Injectable()
export class TenantService {
  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    @Optional() @Inject(PRISMA_SYSTEM) private readonly system?: Prisma,
  ) {}

  async roleFor(userId: string, siteId: string): Promise<string | null> {
    if (!this.prisma) return null;
    const membership = await this.prisma.membership.findUnique({ where: { userId_siteId: { userId, siteId } } });
    return membership?.rbacRole ?? null;
  }

  /** Pre-multitenancy admin bootstrap: a user with zero memberships keeps
   *  Owner access to the default site until an Owner assigns them properly. */
  async bootstrapRole(userId: string, siteId: string): Promise<string | null> {
    if (!this.prisma) return null;
    const count = await this.prisma.membership.count({ where: { userId } });
    if (count === 0 && siteId === DEFAULT_SITE_ID) return 'Owner';
    return null;
  }

  async hasCapability(role: string, capability: string): Promise<boolean> {
    if (this.prisma) {
      const row = await this.prisma.permission.findUnique({ where: { role_capability: { role, capability } } });
      if (row) return true;
      // Fall through to the compiled matrix when the seed is absent.
    }
    return ROLE_CAPABILITIES[role]?.includes(capability) ?? false;
  }

  async listSites() {
    const db = this.system ?? this.prisma;
    if (!db) return [];
    return db.site.findMany({ orderBy: { createdAt: 'asc' } });
  }

  /** Resolve the owning site of a camera (zones/events/history fan out via camera). */
  async siteForCamera(cameraId: string): Promise<string | null> {
    if (!this.prisma) return null;
    const cam = await this.prisma.camera.findUnique({ where: { id: cameraId } });
    return cam?.siteId ?? null;
  }

  /** Resolve the owning site by Frigate key (ingest path, pre-registration). */
  async siteForFrigate(frigateId: string): Promise<string | null> {
    if (!this.prisma) return null;
    const cam = await this.prisma.camera.findUnique({ where: { frigateId } });
    return cam?.siteId ?? null;
  }

  async createSite(name: string, org?: string) {
    if (!this.prisma) throw new HttpException('sites require Postgres', HttpStatus.SERVICE_UNAVAILABLE);
    return this.prisma.site.create({ data: { name, org: org ?? 'default' } });
  }

  async invite(userId: string, siteId: string, rbacRole: string) {
    if (!this.prisma) throw new HttpException('memberships require Postgres', HttpStatus.SERVICE_UNAVAILABLE);
    return this.prisma.membership.upsert({
      where: { userId_siteId: { userId, siteId } },
      update: { rbacRole },
      create: { userId, siteId, rbacRole },
    });
  }

  /**
   * Run fn inside one transaction with app.site_id bound transaction-locally,
   * so RLS policies bite on every statement in the unit. Degraded (no DB) or
   * null-site calls run unscoped. Nested calls reuse the ambient transaction.
   */
  async transact<T>(siteId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
    if (!this.prisma || !siteId || txStore.getStore()) return fn();
    const client = this.prisma as unknown as {
      $transaction: (fn: (tx: unknown) => Promise<T>) => Promise<T>;
      $executeRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>;
    };
    return client.$transaction(async (tx) => {
      await (tx as typeof client).$executeRaw`SELECT set_config('app.site_id', ${siteId}, true)`;
      return txStore.run(tx as never, fn);
    });
  }
}

@Injectable()
export class TenantInterceptor implements NestInterceptor {
  constructor(
    private readonly tenants: TenantService,
    private readonly refs: ModuleRef,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ tenant?: TenantContext }>();
    return from(this.run(req, next));
  }

  private async run(ctx: { tenant?: TenantContext }, next: CallHandler): Promise<unknown> {
    const siteId = ctx.tenant?.siteId;
    if (!siteId) return next.handle().toPromise();
    return this.tenants.transact(siteId, async () => {
      const res = await next.handle().toPromise();
      // Drain the audit chain before the transaction commits — fire-and-forget
      // persists queued behind the tail would otherwise land on a closed tx.
      try {
        await this.refs.get<{ drain: () => Promise<void> }>('AUDIT_SERVICE', { strict: false })?.drain();
      } catch {
        /* audit must never break the request path */
      }
      return res;
    });
  }
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly tenants: TenantService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      tenant?: TenantContext;
    }>();

    const header = req.headers.authorization ?? '';
    const [, token] = header.split(' ');
    if (!token) siteForbidden();
    let sub = '';
    try {
      const payload = this.jwt.decode(token) as { sub?: string } | null;
      // JwtAuthGuard already verified the signature; decode extracts the subject.
      sub = payload?.sub ?? '';
    } catch {
      siteForbidden();
    }
    if (!sub) siteForbidden();

    if (this.reflector.getAllAndOverride<boolean>(NO_SITE_KEY, [ctx.getHandler(), ctx.getClass()])) return true;

    const siteId = req.headers['x-site-id'] ?? '';
    if (!siteId) siteForbidden();

    let role = await this.tenants.roleFor(sub, siteId);
    role ??= await this.tenants.bootstrapRole(sub, siteId);
    if (!role) siteForbidden();

    const required = this.reflector.getAllAndOverride<string[]>(REQUIRE_CAPABILITY_KEY, [ctx.getHandler(), ctx.getClass()]) ?? [];
    for (const capability of required) {
      if (!(await this.tenants.hasCapability(role as string, capability))) siteForbidden();
    }

    req.tenant = { siteId, userId: sub, role: role as string };
    return true;
  }
}

class CreateSiteDto {
  @IsString() name!: string;
  @IsString() @IsOptional() org?: string;
}

class InviteDto {
  @IsString() userId!: string;
  @IsString() siteId!: string;
  @IsString() rbacRole!: string;
}

@Controller('sites')
export class SitesController {
  constructor(private readonly tenants: TenantService) {}

  @Get() @NoSite() list() {
    return this.tenants.listSites();
  }

  @Post()
  @RequireCapability('users.manage')
  create(@Body() dto: CreateSiteDto) {
    return this.tenants.createSite(dto.name, dto.org);
  }

  @Post('invite')
  @RequireCapability('users.manage')
  invite(@Body() dto: InviteDto) {
    if (!isUuid(dto.userId) || !isUuid(dto.siteId)) throw new BadRequestException('userId and siteId must be UUIDs');
    return this.tenants.invite(dto.userId, dto.siteId, dto.rbacRole);
  }
}

@Module({ imports: [DbModule], controllers: [SitesController], providers: [TenantService], exports: [TenantService] })
export class TenantModule {}

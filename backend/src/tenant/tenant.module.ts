import { BadRequestException, CanActivate, Controller, Delete, ExecutionContext, Get, HttpException, HttpStatus, Inject, Injectable, Module, NestInterceptor, Optional, Param, Post, Body, CallHandler, Req, SetMetadata } from '@nestjs/common';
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

  /**
   * Site creation is picker-independent: any caller holding users.manage in
   * at least one site (or a bootstrap user with zero memberships, mirroring
   * bootstrapRole) may create sites. Scoping creation to the currently-picked
   * site stranded users with an empty picker or a foreign site selected.
   */
  async canManageSites(userId: string): Promise<boolean> {
    if (!this.prisma) return false;
    const memberships = await this.prisma.membership.findMany({ where: { userId } });
    if (memberships.length === 0) return true;
    for (const m of memberships) {
      if (await this.hasCapability(m.rbacRole, 'users.manage')) return true;
    }
    return false;
  }

  async listSites(userId?: string) {
    const db = this.system ?? this.prisma;
    if (!db) return [];
    // Members see only their own sites: offering a site the caller cannot
    // enter turns the picker into a 403 trap. Bootstrap users (zero
    // memberships) keep the legacy global view.
    if (userId && this.prisma) {
      const memberships = await this.prisma.membership.findMany({ where: { userId }, select: { siteId: true } });
      if (memberships.length > 0) {
        return db.site.findMany({
          where: { id: { in: memberships.map((m) => m.siteId) } },
          orderBy: { createdAt: 'asc' },
        });
      }
    }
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

  async membershipCount(userId: string): Promise<number> {
    if (!this.prisma) return 0;
    return this.prisma.membership.count({ where: { userId } });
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
   * Delete an empty site: refuses the default site and sites that still own
   * cameras (move or delete those first), cascades memberships. Camera and
   * event rows carry bare UUIDs (no FK), so nothing else blocks deletion —
   * the trail keeps referencing the gone id, as with deleted users.
   */
  async deleteSite(siteId: string) {
    if (!this.prisma) throw new HttpException('sites require Postgres', HttpStatus.SERVICE_UNAVAILABLE);
    if (siteId === DEFAULT_SITE_ID) throw new BadRequestException('cannot delete the default site');
    const existing = await this.prisma.site.findUnique({ where: { id: siteId } });
    if (!existing) throw new BadRequestException('unknown site');
    const cameras = await this.prisma.camera.count({ where: { siteId } });
    if (cameras > 0) throw new HttpException('site still has cameras — move or delete them first', HttpStatus.CONFLICT);
    await this.prisma.membership.deleteMany({ where: { siteId } });
    await this.prisma.site.delete({ where: { id: siteId } });
    return { id: siteId, deleted: true };
  }

  /**
   * Run fn inside one transaction with app.site_id bound transaction-locally,
   * so RLS policies bite on every statement in the unit. Degraded (no DB) or
   * null-site calls run unscoped. Nested calls reuse the ambient transaction.
   */
  async transact<T>(siteId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
    if (!this.prisma || !siteId || txStore.getStore()) return fn();
    const client = this.prisma as unknown as {
      $transaction: (fn: (tx: unknown) => Promise<T>, opts?: { timeout?: number }) => Promise<T>;
      $executeRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>;
    };
    // Long ceiling: provisioning (preflight + Frigate restart + frame wait)
    // runs inside request handlers; the default 5s transaction timeout turned
    // every slow-but-successful provision into a 500 with a dead audit drain.
    return client.$transaction(async (tx) => {
      await (tx as typeof client).$executeRaw`SELECT set_config('app.site_id', ${siteId}, true)`;
      return txStore.run(tx as never, fn);
    }, { timeout: 300000 });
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
      userId?: string;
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
    // Stashed for @NoSite() handlers (e.g. site creation) that authorize
    // without a site-scoped tenant context.
    req.userId = sub;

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

  @Get() @NoSite() list(@Req() req: { userId?: string }) {
    return this.tenants.listSites(req.userId);
  }

  @Post()
  @NoSite()
  async create(@Req() req: { userId?: string }, @Body() dto: CreateSiteDto) {
    // Picker-independent: authorized by users.manage held in ANY site, not
    // the currently-selected one. The creator becomes Owner of the new site
    // so it is immediately usable instead of membership-stranded.
    const sub = req.userId ?? '';
    if (!sub || !(await this.tenants.canManageSites(sub))) siteForbidden();
    // A bootstrap caller (zero memberships) reaches the default site only via
    // bootstrapRole — granting them a first real membership would silently end
    // that. Preserve their prior access with a default-site Owner grant: no
    // escalation, they already had Owner there.
    const hadZero = (await this.tenants.membershipCount(sub)) === 0;
    const site = await this.tenants.createSite(dto.name, dto.org);
    await this.tenants.invite(sub, (site as { id: string }).id, 'Owner');
    if (hadZero) await this.tenants.invite(sub, DEFAULT_SITE_ID, 'Owner');
    return site;
  }

  @Post('invite')
  @RequireCapability('users.manage')
  invite(@Body() dto: InviteDto) {
    if (!isUuid(dto.userId) || !isUuid(dto.siteId)) throw new BadRequestException('userId and siteId must be UUIDs');
    return this.tenants.invite(dto.userId, dto.siteId, dto.rbacRole);
  }

  @Delete(':id')
  async remove(@Req() req: { userId?: string }, @Param('id') id: string) {
    // Only an Owner OF THE TARGET site may delete it (not merely a manager
    // of whichever site is currently picked). Empty sites only; the default
    // site is never deletable.
    if (!isUuid(id)) throw new BadRequestException('site id must be a UUID');
    const sub = req.userId ?? '';
    if (!sub || (await this.tenants.roleFor(sub, id)) !== 'Owner') siteForbidden();
    return this.tenants.deleteSite(id);
  }
}

@Module({ imports: [DbModule], controllers: [SitesController], providers: [TenantService], exports: [TenantService] })
export class TenantModule {}

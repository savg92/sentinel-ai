import { BadRequestException, Body, Controller, Delete, Get, Inject, Injectable, Module, Optional, Param, Post, Put } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Area as AreaRow } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { AuditModule } from '../audit/audit.module';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { isUuid } from '../common/uuid';
import { SiteId } from '../tenant/site-id';
import { RequireCapability, siteForbidden } from '../tenant/tenant.module';

export interface Area {
  id: string;
  name: string;
  siteId?: string | null;
  cameras: Array<{ id: string; name: string }>;
}

class AddCameraDto {
  @IsString() cameraId!: string;
}

const toArea = (a: AreaRow, cameras: Array<{ id: string; name: string }> = []): Area => ({
  id: a.id,
  name: a.name,
  siteId: a.siteId,
  cameras,
});

class CreateAreaDto {
  @IsString() @MaxLength(100) name!: string;
}

class UpdateAreaDto {
  @IsString() @MaxLength(100) @IsOptional() name?: string;
}

@Injectable()
export class AreasService {
  private readonly memory = new Map<string, Area>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async list(siteId?: string): Promise<Area[]> {
    if (this.prisma) {
      const rows = await this.prisma.area.findMany({
        where: siteId ? { siteId } : {},
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const areaIds = rows.map((r) => r.id);
      const links = areaIds.length
        ? await this.prisma.cameraArea.findMany({ where: { areaId: { in: areaIds } } })
        : [];
      const cams = links.length
        ? await this.prisma.camera.findMany({
            where: { id: { in: [...new Set(links.map((m) => m.cameraId))] } },
            select: { id: true, name: true },
          })
        : [];
      const names = new Map(cams.map((c) => [c.id, c.name]));
      const byArea = new Map<string, Array<{ id: string; name: string }>>();
      for (const m of links) {
        const list = byArea.get(m.areaId) ?? [];
        list.push({ id: m.cameraId, name: names.get(m.cameraId) ?? m.cameraId });
        byArea.set(m.areaId, list);
      }
      return rows.map((r) => toArea(r, byArea.get(r.id) ?? []));
    }
    return [...this.memory.values()]
      .filter((a) => !siteId || !a.siteId || a.siteId === siteId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async create(name: string, siteId?: string | null): Promise<Area> {
    if (this.prisma) {
      return toArea(await this.prisma.area.create({ data: { name, siteId: siteId ?? null } }));
    }
    const area: Area = { id: `area_${Date.now()}`, name, siteId: siteId ?? null, cameras: [] };
    this.memory.set(area.id, area);
    return area;
  }

  async update(id: string, name: string, siteId?: string): Promise<Area | null> {
    if (!isUuid(id)) return null;
    if (this.prisma) {
      const row = await this.prisma.area.findUnique({ where: { id } });
      if (!row) return null;
      if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      return toArea(await this.prisma.area.update({ where: { id }, data: { name } }));
    }
    const cur = this.memory.get(id);
    if (!cur) return null;
    if (siteId && cur.siteId && cur.siteId !== siteId) siteForbidden();
    const next = { ...cur, name };
    this.memory.set(id, next);
    return next;
  }

  async remove(id: string, siteId?: string): Promise<{ id: string; deleted: boolean }> {
    // Memberships cascade per the FK — deleting an area never deletes cameras.
    if (!isUuid(id)) return { id, deleted: false };
    if (this.prisma) {
      const row = await this.prisma.area.findUnique({ where: { id } });
      if (!row) return { id, deleted: false };
      if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      await this.prisma.area.delete({ where: { id } });
    } else {
      const cur = this.memory.get(id);
      if (!cur) return { id, deleted: false };
      if (siteId && cur.siteId && cur.siteId !== siteId) siteForbidden();
      this.memory.delete(id);
    }
    return { id, deleted: true };
  }

  /** Shared-site guard used by both membership directions. */
  private async checkMemberSite(areaId: string, cameraId: string, siteId?: string): Promise<void> {
    if (!isUuid(areaId) || !isUuid(cameraId)) throw new BadRequestException('unknown area or camera');
    if (!this.prisma) return;
    const [area, cam] = await Promise.all([
      this.prisma.area.findUnique({ where: { id: areaId } }),
      this.prisma.camera.findUnique({ where: { id: cameraId } }),
    ]);
    if (!area || !cam) throw new BadRequestException('unknown area or camera');
    // Both sides must live in the request site (when set); cross-site links
    // are 403 site_forbidden, never silent.
    for (const owner of [area.siteId, cam.siteId]) {
      if (siteId && owner && owner !== siteId) siteForbidden();
    }
    if (area.siteId && cam.siteId && area.siteId !== cam.siteId) siteForbidden();
  }

  async addCamera(areaId: string, cameraId: string, siteId?: string): Promise<{ areaId: string; cameraId: string }> {
    await this.checkMemberSite(areaId, cameraId, siteId);
    if (this.prisma) {
      await this.prisma.cameraArea.upsert({
        where: { areaId_cameraId: { areaId, cameraId } },
        create: { areaId, cameraId },
        update: {},
      });
    }
    return { areaId, cameraId };
  }

  async removeCamera(areaId: string, cameraId: string, siteId?: string): Promise<{ areaId: string; cameraId: string }> {
    await this.checkMemberSite(areaId, cameraId, siteId);
    if (this.prisma) {
      await this.prisma.cameraArea.deleteMany({ where: { areaId, cameraId } });
    }
    return { areaId, cameraId };
  }

  /** Area ids for a camera (empty when unassigned). Used for list embedding. */
  async areasFor(cameraId: string): Promise<string[]> {
    if (!this.prisma) return [];
    return (await this.prisma.cameraArea.findMany({ where: { cameraId } })).map((m) => m.areaId);
  }
}

@Controller('areas')
export class AreasController {
  constructor(
    private readonly areas: AreasService,
    private readonly audit: AuditService,
  ) {}

  @Get() list(@SiteId() siteId: string) {
    return this.areas.list(siteId);
  }

  @Post()
  @RequireCapability('cameras.manage')
  async create(@SiteId() siteId: string, @Body() dto: CreateAreaDto) {
    const area = await this.areas.create(dto.name, siteId);
    this.audit.record('area.create', 'area', undefined, siteId);
    return area;
  }

  @Put(':id')
  @RequireCapability('cameras.manage')
  async update(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: UpdateAreaDto) {
    const area = dto.name ? await this.areas.update(id, dto.name, siteId) : null;
    this.audit.record('area.update', 'area', undefined, siteId);
    return area;
  }

  @Delete(':id')
  @RequireCapability('cameras.manage')
  async remove(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.areas.remove(id, siteId);
    this.audit.record('area.delete', 'area', undefined, siteId);
    return res;
  }

  @Post(':id/cameras')
  @RequireCapability('cameras.manage')
  async addCamera(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: AddCameraDto) {
    const res = await this.areas.addCamera(id, dto.cameraId, siteId);
    this.audit.record('area.assign', 'area', undefined, siteId);
    return res;
  }

  @Delete(':id/cameras/:cameraId')
  @RequireCapability('cameras.manage')
  async removeCamera(@SiteId() siteId: string, @Param('id') id: string, @Param('cameraId') cameraId: string) {
    const res = await this.areas.removeCamera(id, cameraId, siteId);
    this.audit.record('area.unassign', 'area', undefined, siteId);
    return res;
  }
}

@Module({ imports: [DbModule, AuditModule], controllers: [AreasController], providers: [AreasService], exports: [AreasService] })
export class AreasModule {}

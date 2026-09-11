import { Body, Controller, Delete, Get, Inject, Injectable, Module, Optional, Param, Post, Put } from '@nestjs/common';
import { IsArray, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import type { Zone as ZoneRow } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { AuditModule } from '../audit/audit.module';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';

export interface Zone {
  id: string;
  cameraId: string;
  name: string;
  polygonCoords: Array<[number, number]>;
  threatMultiplier: number;
}

const toZone = (z: ZoneRow): Zone => ({
  id: z.id,
  cameraId: z.cameraId,
  name: z.name,
  polygonCoords: z.polygonCoords as Array<[number, number]>,
  threatMultiplier: z.threatMultiplier,
});

class CreateZoneDto {
  @IsString() name!: string;
  @IsArray() polygonCoords!: Array<[number, number]>;
  @IsNumber() @Min(0.1) @Max(5) @IsOptional() threatMultiplier?: number;
}

class UpdateZoneDto {
  @IsString() @IsOptional() name?: string;
  @IsArray() @IsOptional() polygonCoords?: Array<[number, number]>;
  @IsNumber() @Min(0.1) @Max(5) @IsOptional() threatMultiplier?: number;
}

@Injectable()
export class ZonesService {
  private readonly memory = new Map<string, Zone>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async forCamera(cameraId: string): Promise<Zone[]> {
    if (!this.prisma) return [...this.memory.values()].filter((z) => z.cameraId === cameraId);
    return (await this.prisma.zone.findMany({ where: { cameraId } })).map(toZone);
  }

  async create(cameraId: string, dto: CreateZoneDto): Promise<Zone> {
    if (this.prisma) {
      return toZone(
        await this.prisma.zone.create({
          data: { cameraId, name: dto.name, polygonCoords: dto.polygonCoords, threatMultiplier: dto.threatMultiplier ?? 1.0 },
        }),
      );
    }
    const zone: Zone = { id: `zone_${Date.now()}`, cameraId, name: dto.name, polygonCoords: dto.polygonCoords, threatMultiplier: dto.threatMultiplier ?? 1.0 };
    this.memory.set(zone.id, zone);
    return zone;
  }

  async update(id: string, dto: UpdateZoneDto): Promise<Zone | null> {
    if (this.prisma) {
      try {
        return toZone(
          await this.prisma.zone.update({
            where: { id },
            data: {
              ...(dto.name ? { name: dto.name } : {}),
              ...(dto.polygonCoords ? { polygonCoords: dto.polygonCoords } : {}),
              ...(dto.threatMultiplier !== undefined ? { threatMultiplier: dto.threatMultiplier } : {}),
            },
          }),
        );
      } catch {
        return null;
      }
    }
    const cur = this.memory.get(id);
    if (!cur) return null;
    const next = { ...cur, ...dto, id };
    this.memory.set(id, next);
    return next;
  }

  async remove(id: string): Promise<{ id: string; deleted: boolean }> {
    // Dependent rules cascade per the FK (05-data-model.md).
    if (this.prisma) await this.prisma.zone.delete({ where: { id } }).catch(() => null);
    else this.memory.delete(id);
    return { id, deleted: true };
  }
}

@Controller()
export class ZonesController {
  constructor(
    private readonly zones: ZonesService,
    private readonly audit: AuditService,
  ) {}

  @Get('cameras/:id/zones') forCamera(@Param('id') id: string) {
    return this.zones.forCamera(id);
  }

  @Post('cameras/:id/zones')
  async create(@Param('id') id: string, @Body() dto: CreateZoneDto) {
    const zone = await this.zones.create(id, dto);
    this.audit.record('zone.create', 'zone', undefined);
    return zone;
  }

  @Put('zones/:id')
  async update(@Param('id') id: string, @Body() dto: UpdateZoneDto) {
    const zone = await this.zones.update(id, dto);
    this.audit.record('zone.update', 'zone', undefined);
    return zone;
  }

  @Delete('zones/:id')
  async remove(@Param('id') id: string) {
    const res = await this.zones.remove(id);
    this.audit.record('zone.delete', 'zone', undefined);
    return res;
  }
}

@Module({ imports: [DbModule, AuditModule], controllers: [ZonesController], providers: [ZonesService], exports: [ZonesService] })
export class ZonesModule {}

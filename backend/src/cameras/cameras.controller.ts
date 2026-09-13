import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { SiteId } from '../tenant/site-id';
import { RequireCapability, siteForbidden } from '../tenant/tenant.module';
import { CamerasService } from './cameras.service';

class CreateCameraDto {
  @IsString() name!: string;
  @IsString() rtspUrl!: string;
  @IsString() @IsOptional() sourceType?: string;
  @IsInt() @Min(1) @IsOptional() retentionDays?: number;
  @IsString() @IsOptional() siteId?: string;
  @IsString() @IsOptional() onvifHost?: string;
  @IsInt() @Min(1) @IsOptional() onvifPort?: number;
  @IsString() @IsOptional() onvifUser?: string;
  @IsString() @IsOptional() onvifPass?: string;
  @IsInt() @Min(1) @IsOptional() width?: number;
  @IsInt() @Min(1) @IsOptional() height?: number;
  @IsInt() @Min(1) @IsOptional() fps?: number;
  @IsInt() @Min(1) @IsOptional() bitrateKbps?: number;
}

class PtzDto {
  @IsString() action!: string;
  @IsString() @IsOptional() preset?: string;
  @IsInt() @Min(1) @IsOptional() speed?: number;
}

@Controller('cameras')
export class CamerasController {
  constructor(
    private readonly cameras: CamerasService,
    private readonly audit: AuditService,
  ) {}

  private async inSite(id: string, siteId: string) {
    const cam = await this.cameras.findById(id);
    if (cam && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return cam;
  }

  @Get() list(@SiteId() siteId: string) { return this.cameras.list(siteId); }

  @Post()
  @RequireCapability('cameras.manage')
  async create(@SiteId() siteId: string, @Body() dto: CreateCameraDto) {
    const cam = await this.cameras.create({
      name: dto.name,
      rtspUrl: dto.rtspUrl,
      frigateId: dto.name.toLowerCase().replace(/\s+/g, '_'),
      sourceType: dto.sourceType ?? 'rtsp',
      retentionDays: dto.retentionDays ?? 90,
      siteId: dto.siteId ?? siteId,
      onvifHost: dto.onvifHost ?? null,
      onvifPort: dto.onvifPort ?? null,
      onvifUser: dto.onvifUser ?? null,
      onvifPass: dto.onvifPass ?? null,
      width: dto.width ?? null,
      height: dto.height ?? null,
      fps: dto.fps ?? null,
      bitrateKbps: dto.bitrateKbps ?? null,
    });
    this.audit.record('camera.create', 'camera', undefined, siteId);
    return cam;
  }

  @Put(':id')
  @RequireCapability('cameras.manage')
  async update(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: Partial<CreateCameraDto>) {
    const cam = await this.cameras.update(id, dto, siteId);
    this.audit.record('camera.update', 'camera', undefined, siteId);
    return cam;
  }

  @Delete(':id')
  @RequireCapability('cameras.manage')
  async remove(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.cameras.remove(id, siteId);
    this.audit.record('camera.delete', 'camera', undefined, siteId);
    return res;
  }

  @Get(':id/stream') async stream(@SiteId() siteId: string, @Param('id') id: string) {
    await this.inSite(id, siteId);
    return this.cameras.stream(id);
  }

  @Get(':id/recordings')
  async recordings(@SiteId() siteId: string, @Param('id') id: string, @Query('from') from: string, @Query('to') to: string) {
    await this.inSite(id, siteId);
    return this.cameras.recordings(id, from, to);
  }

  @Get(':id/storage-estimate') async storage(@SiteId() siteId: string, @Param('id') id: string) {
    await this.inSite(id, siteId);
    return this.cameras.storageEstimate(id);
  }

  @Post(':id/ptz')
  @RequireCapability('cameras.manage')
  async ptz(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: PtzDto) {
    const res = await this.cameras.ptz(id, dto.action as 'up' | 'down' | 'left' | 'right' | 'stop' | 'preset', { preset: dto.preset, speed: dto.speed }, siteId);
    this.audit.record('camera.ptz', 'camera', undefined, siteId);
    return res;
  }
}

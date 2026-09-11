import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { CamerasService } from './cameras.service';

class CreateCameraDto {
  @IsString() name!: string;
  @IsString() rtspUrl!: string;
  @IsString() @IsOptional() sourceType?: string;
  @IsInt() @Min(1) @IsOptional() retentionDays?: number;
  @IsInt() @Min(1) @IsOptional() width?: number;
  @IsInt() @Min(1) @IsOptional() height?: number;
  @IsInt() @Min(1) @IsOptional() fps?: number;
  @IsInt() @Min(1) @IsOptional() bitrateKbps?: number;
}

@Controller('cameras')
export class CamerasController {
  constructor(
    private readonly cameras: CamerasService,
    private readonly audit: AuditService,
  ) {}

  @Get() list() { return this.cameras.list(); }

  @Post()
  async create(@Body() dto: CreateCameraDto) {
    const cam = await this.cameras.create({
      name: dto.name,
      rtspUrl: dto.rtspUrl,
      frigateId: dto.name.toLowerCase().replace(/\s+/g, '_'),
      sourceType: dto.sourceType ?? 'rtsp',
      retentionDays: dto.retentionDays ?? 90,
      width: dto.width ?? null,
      height: dto.height ?? null,
      fps: dto.fps ?? null,
      bitrateKbps: dto.bitrateKbps ?? null,
    });
    this.audit.record('camera.create', 'camera', undefined);
    return cam;
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: Partial<CreateCameraDto>) {
    const cam = await this.cameras.update(id, dto);
    this.audit.record('camera.update', 'camera', undefined);
    return cam;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.cameras.remove(id);
    this.audit.record('camera.delete', 'camera', undefined);
    return res;
  }

  @Get(':id/stream') stream(@Param('id') id: string) { return this.cameras.stream(id); }

  @Get(':id/recordings')
  recordings(@Param('id') id: string, @Query('from') from: string, @Query('to') to: string) {
    return this.cameras.recordings(id, from, to);
  }

  @Get(':id/storage-estimate') storage(@Param('id') id: string) { return this.cameras.storageEstimate(id); }
}

import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { CamerasService } from './cameras.service';

class CreateCameraDto {
  @IsString() name!: string;
  @IsString() rtspUrl!: string;
  @IsString() @IsOptional() sourceType?: string;
  @IsInt() @Min(1) @IsOptional() retentionDays?: number;
}

@Controller('cameras')
export class CamerasController {
  constructor(private readonly cameras: CamerasService) {}

  @Get() list() { return this.cameras.list(); }

  @Post()
  create(@Body() dto: CreateCameraDto) {
    return this.cameras.create({
      name: dto.name,
      rtspUrl: dto.rtspUrl,
      frigateId: dto.name.toLowerCase().replace(/\s+/g, '_'),
      sourceType: dto.sourceType ?? 'rtsp',
      retentionDays: dto.retentionDays ?? 90,
    });
  }

  @Put(':id') update(@Param('id') id: string, @Body() dto: Partial<CreateCameraDto>) { return { id, ...dto }; }
  @Delete(':id') remove(@Param('id') id: string) { return { id, deleted: true }; }
  @Get(':id/stream') stream(@Param('id') id: string) { return this.cameras.stream(id); }

  @Get(':id/recordings')
  recordings(@Param('id') id: string, @Query('from') from: string, @Query('to') to: string) {
    return this.cameras.recordings(id, from, to);
  }

  @Get(':id/storage-estimate') storage(@Param('id') id: string) { return this.cameras.storageEstimate(id); }
}

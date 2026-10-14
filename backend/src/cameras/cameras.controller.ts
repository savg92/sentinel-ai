import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request } from 'express';
import type { Response } from 'express';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { Public } from '../auth/jwt.guard';
import { redactRtsp } from '../common/secrets';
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

class DiscoverDto {
  @IsString() host!: string;
  @IsInt() @Min(1) @IsOptional() port?: number;
  @IsString() @IsOptional() username?: string;
  @IsString() @IsOptional() password?: string;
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

  @Get(':id')
  async one(@SiteId() siteId: string, @Param('id') id: string) {
    // Direct lookup so detail pages never fall back to a raw id: same-site
    // resolves the name, cross-site is a precise 403, unknown is a 404.
    const cam = await this.inSite(id, siteId);
    if (!cam) throw new NotFoundException('unknown camera');
    return { ...cam, rtspUrl: redactRtsp(cam.rtspUrl) };
  }

  @Post('discover/onvif')
  @RequireCapability('cameras.manage')
  async discover(@SiteId() siteId: string, @Body() dto: DiscoverDto) {
    // Pre-camera probe, scoped like creation: only camera managers may ask
    // the backend to interrogate LAN devices (the answer can contain stream
    // credentials, so Viewers must not reach it).
    void siteId;
    return this.cameras.discoverOnvif({ host: dto.host, port: dto.port, username: dto.username, password: dto.password });
  }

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

  @Get(':id/mjpeg')
  @Public()
  async mjpeg(
    @Param('id') id: string,
    @Query('t') token: string | undefined,
    @Res() res: Response,
  ) {
    // Browser <img> tags cannot send Authorization headers, so live view
    // authenticates with a short-lived view token minted below (?t=).
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token as string, id);
    // First frame up front: failure here is a 400 (unknown/no frame) so the
    // player offers retry; afterwards the loop best-efforts until disconnect.
    const first = await this.cameras.mjpegFrame(id, siteId);
    res.setHeader('Content-Type', 'multipart/x-mixed-replace; boundary=frame');
    res.setHeader('Cache-Control', 'no-store');
    const send = (jpeg: Buffer): Promise<void> =>
      new Promise((resolve) => {
        if (res.writableEnded) return resolve();
        const head = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`;
        res.write(head);
        if (!res.write(jpeg)) res.once('drain', () => resolve());
        else resolve();
      });
    const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    try {
      await send(first.jpeg);
      res.write('\r\n');
      for (;;) {
        if (res.writableEnded) break;
        await pause(500);
        if (res.writableEnded) break;
        try {
          const { jpeg } = await this.cameras.mjpegFrame(id, siteId);
          await send(jpeg);
          res.write('\r\n');
        } catch {
          /* transient Frigate/read failure: skip the frame, keep streaming */
        }
      }
    } catch {
      /* client went away; stop looping */
    } finally {
      if (!res.writableEnded) res.end();
    }
  }

  @Get(':id/mjpeg-token')
  async mjpegToken(@SiteId() siteId: string, @Param('id') id: string, @Req() req: Request) {
    await this.inSite(id, siteId);
    const sub = (req as unknown as { userId?: string }).userId ?? '';
    return this.cameras.mintView(id, siteId, sub);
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

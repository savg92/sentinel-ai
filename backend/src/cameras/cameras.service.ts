import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Camera as CameraRow } from '@prisma/client';
import { redactRtsp } from '../common/secrets';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';

export interface Camera {
  id: string;
  name: string;
  frigateId: string;
  rtspUrl: string;
  sourceType: string;
  retentionDays: number;
}

const toCamera = (e: CameraRow): Camera => ({
  id: e.id,
  name: e.name,
  frigateId: e.frigateId,
  rtspUrl: e.rtspUrl ?? '',
  sourceType: e.sourceType,
  retentionDays: e.retentionDays,
});

@Injectable()
export class CamerasService {
  private readonly log = new Logger(CamerasService.name);
  // Degraded-mode store used when Postgres is unreachable (see DbModule).
  private readonly memory = new Map<string, Camera>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async list(): Promise<Camera[]> {
    const all = this.prisma ? (await this.prisma.camera.findMany()).map(toCamera) : [...this.memory.values()];
    return all.map((c) => ({ ...c, rtspUrl: redactRtsp(c.rtspUrl) }));
  }

  async create(dto: Omit<Camera, 'id'> & { id?: string }): Promise<Camera> {
    let cam: Camera;
    if (this.prisma) {
      cam = toCamera(
        await this.prisma.camera.create({
          data: {
            name: dto.name,
            frigateId: dto.frigateId,
            rtspUrl: dto.rtspUrl,
            sourceType: dto.sourceType,
            retentionDays: dto.retentionDays,
          },
        }),
      );
    } else {
      cam = { ...dto, id: dto.id ?? `cam_${Date.now()}` };
      this.memory.set(cam.id, cam);
    }
    // FR-API-03: provision into Frigate without manual config edits.
    // Best-effort and never fatal: a Frigate outage must not block onboarding.
    const provisioned = await this.provisionFrigate(cam, dto.rtspUrl);
    if (!provisioned) this.log.warn(`frigate provisioning deferred for camera ${cam.id}`);
    return { ...cam, rtspUrl: redactRtsp(cam.rtspUrl) };
  }

  async update(id: string, dto: Partial<Camera>): Promise<Camera | null> {
    if (this.prisma) {
      try {
        const row = await this.prisma.camera.update({
          where: { id },
          data: {
            ...(dto.name ? { name: dto.name } : {}),
            ...(dto.rtspUrl ? { rtspUrl: dto.rtspUrl } : {}),
            ...(dto.sourceType ? { sourceType: dto.sourceType } : {}),
            ...(dto.retentionDays ? { retentionDays: dto.retentionDays } : {}),
          },
        });
        return { ...toCamera(row), rtspUrl: redactRtsp(row.rtspUrl ?? '') };
      } catch {
        return null;
      }
    }
    const cur = this.memory.get(id);
    if (!cur) return null;
    const next = { ...cur, ...dto, id };
    this.memory.set(id, next);
    return { ...next, rtspUrl: redactRtsp(next.rtspUrl) };
  }

  async remove(id: string): Promise<{ id: string; deleted: boolean }> {
    // Never deletes Frigate recordings — only the Sentinel-side registration.
    if (this.prisma) await this.prisma.camera.delete({ where: { id } }).catch(() => null);
    else this.memory.delete(id);
    return { id, deleted: true };
  }

  /** Resolve a Frigate camera name to a Sentinel camera id, auto-registering
   *  unknown Frigate cameras as placeholders so ingestion never drops events. */
  async findOrCreatePlaceholder(frigateId: string): Promise<string> {
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { frigateId } });
      if (row) return row.id;
      const created = await this.prisma.camera.create({
        data: { name: frigateId, frigateId, rtspUrl: null, sourceType: 'auto', retentionDays: 90 },
      });
      return created.id;
    }
    for (const c of this.memory.values()) if (c.frigateId === frigateId) return c.id;
    const cam: Camera = { id: `cam_${Date.now()}`, name: frigateId, frigateId, rtspUrl: '', sourceType: 'auto', retentionDays: 90 };
    this.memory.set(cam.id, cam);
    return cam.id;
  }

  async findById(id: string): Promise<Camera | null> {
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      return row ? toCamera(row) : null;
    }
    return this.memory.get(id) ?? null;
  }

  stream(id: string) {
    // go2rtc WebRTC SDP config; MJPEG fallback when WebRTC unavailable (NFR-PERF-02).
    return { cameraId: id, webrtc: { url: `http://frigate:8555/webrtc?src=${id}` }, mjpegFallback: `/api/v1/cameras/${id}/mjpeg` };
  }

  recordings(id: string, from: string, to: string) {
    // FR-API-04: proxy/link to Frigate-managed recordings for a time range.
    return { cameraId: id, from, to, url: `${process.env.FRIGATE_URL ?? 'http://frigate:5000'}/vod/${id}?from=${from}&to=${to}` };
  }

  storageEstimate(id: string) {
    // FR-STORE-01 stub: real math (resolution × bitrate × retention) lands M1.
    return { cameraId: id, retentionDays: 90, estimatedGb: 42, runwayDays: 90 };
  }

  private async provisionFrigate(cam: Camera, rtspUrl: string): Promise<boolean> {
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      try {
        // Frigate's exact provisioning endpoint varies by version; this is
        // best-effort — a non-2xx just means an operator confirms in Frigate.
        const res = await fetch(`${base}/api/config/camera/${encodeURIComponent(cam.frigateId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: cam.frigateId, ffmpeg: { inputs: [{ path: rtspUrl, roles: ['detect'] }] } }),
          signal: ctl.signal,
        });
        return res.ok;
      } finally {
        clearTimeout(t);
      }
    } catch (err) {
      this.log.warn(`frigate provision failed for ${cam.frigateId}: ${(err as Error).message}`);
      return false;
    }
  }
}

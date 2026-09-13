import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Camera as CameraRow } from '@prisma/client';
import { redactRtsp } from '../common/secrets';
import { isUuid } from '../common/uuid';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { ptzRequest, type PtzAction } from './onvif-ptz';
import { siteForbidden } from '../tenant/tenant.module';

export interface Camera {
  id: string;
  name: string;
  frigateId: string;
  rtspUrl: string;
  sourceType: string;
  retentionDays: number;
  siteId?: string | null;
  onvifHost?: string | null;
  onvifPort?: number | null;
  onvifUser?: string | null;
  provisioning?: { ok: boolean; reason: string };
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  bitrateKbps?: number | null;
}

const toCamera = (e: CameraRow): Camera => ({
  id: e.id,
  name: e.name,
  frigateId: e.frigateId,
  rtspUrl: e.rtspUrl ?? '',
  sourceType: e.sourceType,
  retentionDays: e.retentionDays,
  siteId: e.siteId,
  onvifHost: e.onvifHost,
  onvifPort: e.onvifPort,
  onvifUser: e.onvifUser,
  width: e.width,
  height: e.height,
  fps: e.fps,
  bitrateKbps: e.bitrateKbps,
});

/** FR-STORE-01: storage math, extracted pure for testing. */
export function effectiveBitrateKbps(cam: { width?: number | null; height?: number | null; fps?: number | null; bitrateKbps?: number | null }): { kbps: number; assumed: boolean } {
  if (cam.bitrateKbps) return { kbps: cam.bitrateKbps, assumed: false };
  // H.264 rule of thumb ≈ 0.1 bit per pixel per frame.
  const w = cam.width ?? 1920;
  const h = cam.height ?? 1080;
  const fps = cam.fps ?? 15;
  return { kbps: Math.round(((w * h * fps * 0.1) / 1000 + Number.EPSILON) * 10) / 10, assumed: true };
}

export function estimateStorageGb(bitrateKbps: number, retentionDays: number): number {
  const bytesPerSec = (bitrateKbps * 1000) / 8;
  return Math.round(((bytesPerSec * 86400 * retentionDays) / 1e9 + Number.EPSILON) * 100) / 100;
}

@Injectable()
export class CamerasService {
  private readonly log = new Logger(CamerasService.name);
  // Degraded-mode store used when Postgres is unreachable (see DbModule).
  private readonly memory = new Map<string, Camera>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async list(siteId?: string): Promise<Camera[]> {
    const all = this.prisma
      ? (await this.prisma.camera.findMany({ where: siteId ? { siteId } : {} })).map(toCamera)
      : [...this.memory.values()].filter((c) => !siteId || !c.siteId || c.siteId === siteId);
    return all.map((c) => ({ ...c, rtspUrl: redactRtsp(c.rtspUrl) }));
  }

  async create(dto: Omit<Camera, 'id'> & { id?: string; onvifPass?: string | null }): Promise<Camera> {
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
            siteId: dto.siteId ?? null,
            onvifHost: dto.onvifHost ?? null,
            onvifPort: dto.onvifPort ?? null,
            onvifUser: dto.onvifUser ?? null,
            onvifPass: dto.onvifPass ?? null,
            width: dto.width ?? null,
            height: dto.height ?? null,
            fps: dto.fps ?? null,
            bitrateKbps: dto.bitrateKbps ?? null,
          },
        }),
      );
    } else {
      cam = { ...dto, id: dto.id ?? `cam_${Date.now()}` };
      this.memory.set(cam.id, cam);
    }
    // FR-API-03: provision into Frigate without manual config edits.
    // Best-effort and never fatal: a Frigate outage must not block onboarding.
    // Frigate 0.18+ enables API auth by default, so headless provisioning
    // degrades unless the operator shares credentials (08-deployment.md §2).
    const provisioned = await this.provisionFrigate(cam, dto.rtspUrl);
    if (!provisioned.ok) this.log.warn(`frigate provisioning deferred for camera ${cam.id}: ${provisioned.reason}`);
    return { ...cam, rtspUrl: redactRtsp(cam.rtspUrl), provisioning: provisioned };
  }

  async update(id: string, dto: Partial<Camera> & { onvifPass?: string | null }, siteId?: string): Promise<Camera | null> {
    if (!isUuid(id)) return null;
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      // Cross-site ids are 403 site_forbidden, never 404 masking (06-api-spec §1.0).
      if (!row) return null;
      if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      try {
        const row = await this.prisma.camera.update({
          where: { id },
          data: {
            ...(dto.name ? { name: dto.name } : {}),
            ...(dto.rtspUrl ? { rtspUrl: dto.rtspUrl } : {}),
            ...(dto.sourceType ? { sourceType: dto.sourceType } : {}),
            ...(dto.retentionDays ? { retentionDays: dto.retentionDays } : {}),
            ...(dto.onvifHost !== undefined ? { onvifHost: dto.onvifHost } : {}),
            ...(dto.onvifPort !== undefined ? { onvifPort: dto.onvifPort } : {}),
            ...(dto.onvifUser !== undefined ? { onvifUser: dto.onvifUser } : {}),
            ...(dto.onvifPass !== undefined ? { onvifPass: dto.onvifPass } : {}),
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

  async remove(id: string, siteId?: string): Promise<{ id: string; deleted: boolean }> {
    // Never deletes Frigate recordings — only the Sentinel-side registration.
    if (!isUuid(id)) return { id, deleted: false };
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      if (row && siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      await this.prisma.camera.delete({ where: { id } }).catch(() => null);
    } else {
      const cur = this.memory.get(id);
      if (cur && siteId && cur.siteId && cur.siteId !== siteId) siteForbidden();
      this.memory.delete(id);
    }
    return { id, deleted: true };
  }

  /** Resolve a Frigate camera name to a Sentinel camera id, auto-registering
   *  unknown Frigate cameras as placeholders so ingestion never drops events. */
  async findOrCreatePlaceholder(frigateId: string, siteId?: string | null): Promise<string> {
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { frigateId } });
      if (row) return row.id;
      const created = await this.prisma.camera.create({
        data: { name: frigateId, frigateId, rtspUrl: null, sourceType: 'auto', retentionDays: 90, siteId: siteId ?? null },
      });
      return created.id;
    }
    for (const c of this.memory.values()) if (c.frigateId === frigateId) return c.id;
    const cam: Camera = { id: `cam_${Date.now()}_${this.memory.size}`, name: frigateId, frigateId, rtspUrl: '', sourceType: 'auto', retentionDays: 90, siteId: siteId ?? null };
    this.memory.set(cam.id, cam);
    return cam.id;
  }

  async findById(id: string): Promise<Camera | null> {
    if (!isUuid(id)) return null;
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

  /** Drive a PTZ-capable ONVIF camera (06-api-spec §1.2); throws 400 without ONVIF details. */
  async ptz(id: string, action: PtzAction, opts: { preset?: string; speed?: number } = {}, siteId?: string): Promise<{ cameraId: string; action: PtzAction }> {
    const actions: PtzAction[] = ['up', 'down', 'left', 'right', 'stop', 'preset'];
    if (!actions.includes(action)) throw new BadRequestException(`unknown ptz action: ${action}`);
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      if (!row) throw new BadRequestException('unknown camera');
      if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      if (!row.onvifHost) throw new BadRequestException('camera has no ONVIF control-plane configured');
      await ptzRequest(
        { host: row.onvifHost, port: row.onvifPort ?? undefined, username: row.onvifUser ?? undefined, password: row.onvifPass ?? undefined },
        action,
        opts.preset,
        opts.speed,
      );
      return { cameraId: id, action };
    }
    throw new BadRequestException('ptz requires Postgres-backed camera records');
  }

  async storageEstimate(id: string) {    const cam = await this.findById(id);
    const retentionDays = cam?.retentionDays ?? 90;
    const { kbps, assumed } = effectiveBitrateKbps(cam ?? {});
    const estimatedGb = estimateStorageGb(kbps, retentionDays);
    return { cameraId: id, retentionDays, bitrateKbps: kbps, bitrateAssumed: assumed, dailyGb: estimateStorageGb(kbps, 1), estimatedGb };
  }

  private async provisionFrigate(cam: Camera, rtspUrl: string): Promise<{ ok: boolean; reason: string }> {
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      try {
        // Frigate's exact provisioning endpoint varies by version, and 0.18+
        // enables API auth by default — both surface here as a deferral, never
        // an onboarding failure.
        const res = await fetch(`${base}/api/config/camera/${encodeURIComponent(cam.frigateId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: cam.frigateId, ffmpeg: { inputs: [{ path: rtspUrl, roles: ['detect'] }] } }),
          signal: ctl.signal,
        });
        if (res.ok) return { ok: true, reason: 'provisioned' };
        return { ok: false, reason: `frigate ${res.status} (see 08-deployment.md §2 for API-auth setup)` };
      } finally {
        clearTimeout(t);
      }
    } catch (err) {
      return { ok: false, reason: `frigate unreachable: ${(err as Error).message}` };
    }
  }
}

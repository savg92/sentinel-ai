import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Camera as CameraRow } from '@prisma/client';
import { redactRtsp } from '../common/secrets';
import { isUuid } from '../common/uuid';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { ptzRequest, discoverStreamUri, type OnvifDevice, type PtzAction } from './onvif-ptz';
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
  /** True when Frigate currently knows this camera key (best-effort). */
  inFrigate?: boolean;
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
    const known = await this.frigateCameraKeys();
    return all.map((c) => ({ ...c, rtspUrl: redactRtsp(c.rtspUrl), inFrigate: known.includes(c.frigateId) }));
  }

  /**
   * Camera keys Frigate currently serves (via /api/stats). Best-effort:
   * unknown on any failure, so the dashboard degrades to "not configured"
   * instead of breaking the list. Lets the UI tell the operator exactly why
   * a camera shows no picture (missing from config/frigate.yml).
   */
  private async frigateCameraKeys(): Promise<string[]> {
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    try {
      const res = await fetch(`${base}/api/stats`, { signal: ctl.signal });
      if (!res.ok) return [];
      const body = (await res.json()) as { cameras?: Record<string, unknown> };
      return Object.keys(body.cameras ?? {});
    } catch {
      return [];
    } finally {
      clearTimeout(t);
    }
  }

  /**
   * Short-lived view tokens for the MJPEG <img> player. Browser <img> tags
   * cannot send Authorization headers (and cross-origin cookies are
   * SameSite-blocked), so the player mints a token over the authenticated
   * API and appends it as `?t=`. HMAC-SHA256 with a per-boot secret:
   * single-host per ADR, and streams re-mint on every page load anyway.
   * Membership was checked at mint time; mid-stream revocation (≤10min
   * window) is a documented residual, matching signed-URL practice.
   */
  private readonly viewSecret = randomBytes(32);

  mintView(cameraId: string, siteId: string, sub: string): { token: string; expiresIn: number } {
    const expiresIn = 600;
    const payload = Buffer.from(JSON.stringify({ cam: cameraId, site: siteId, sub, exp: Date.now() + expiresIn * 1000 })).toString('base64url');
    const sig = createHmac('sha256', this.viewSecret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expiresIn };
  }

  verifyView(token: string, cameraId: string): string {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) throw new BadRequestException('invalid view token');
    const expected = createHmac('sha256', this.viewSecret).update(payload).digest();
    const actual = Buffer.from(sig, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new BadRequestException('invalid view token');
    }
    let body: { cam?: string; site?: string; exp?: number };
    try {
      body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as typeof body;
    } catch {
      throw new BadRequestException('invalid view token');
    }
    if (!body || body.cam !== cameraId || typeof body.exp !== 'number' || Date.now() > body.exp || !body.site) {
      throw new BadRequestException('invalid view token');
    }
    return body.site;
  }

  /**
   * Frigate camera keys are globally unique, but display names are per-site:
   * two sites must both be able to call a camera "phone". The first claim on
   * a slug keeps the clean key; when it is taken, creation falls back to a
   * site-scoped key (`<site8>_<slug>`). Check-then-create (not exception
   * retry): the request runs inside one RLS transaction, where Postgres
   * aborts everything after the first unique violation. A concurrent race
   * still surfaces as 409 with the same guidance. Provisioning and ingest
   * round-trip whatever key is stored, so scoped keys loop correctly.
   */
  private scopedKey(siteId: string | null | undefined, slug: string): string | null {
    if (!siteId) return null;
    const scoped = `${siteId.replace(/-/g, '').slice(0, 8)}_${slug}`.slice(0, 100);
    return scoped === slug ? null : scoped;
  }

  async create(dto: Omit<Camera, 'id'> & { id?: string; onvifPass?: string | null }): Promise<Camera> {
    let cam: Camera;
    if (this.prisma) {
      const taken = async (frigateId: string) => !!(await this.prisma!.camera.findUnique({ where: { frigateId } }));
      const conflict = (): never => {
        throw new ConflictException(`camera name "${dto.name}" is already in use in this site — edit the existing camera or pick another name`);
      };
      let key = dto.frigateId;
      if (await taken(key)) {
        const scoped = this.scopedKey(dto.siteId, dto.frigateId);
        if (!scoped || (await taken(scoped))) conflict();
        key = scoped as string;
      }
      let row: CameraRow;
      try {
        row = await this.prisma.camera.create({
          data: {
            name: dto.name,
            frigateId: key,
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
        });
      } catch (err) {
        // Only a concurrent race can still trip the constraint after the
        // pre-checks; it carries the same guidance, never a 500.
        if ((err as { code?: string }).code === 'P2002') conflict();
        throw err;
      }
      cam = toCamera(row);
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
        const updated = toCamera(row);
        // A changed stream URL must reach Frigate too — otherwise edits only
        // fix the Sentinel-side record while detection keeps the stale input.
        // Best-effort, like create: Frigate outages never fail the update.
        if (dto.rtspUrl) {
          const provisioned = await this.provisionFrigate(updated, dto.rtspUrl);
          if (!provisioned.ok) this.log.warn(`frigate re-provision deferred for camera ${id}: ${provisioned.reason}`);
          return { ...updated, rtspUrl: redactRtsp(row.rtspUrl ?? ''), provisioning: provisioned };
        }
        return { ...updated, rtspUrl: redactRtsp(row.rtspUrl ?? '') };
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
    // Live view is served through GET /cameras/:id/mjpeg (Frigate snapshots
    // re-emitted as MJPEG); the webrtc field is informational only.
    return { cameraId: id, mjpeg: `/api/v1/cameras/${id}/mjpeg` };
  }

  /**
   * Live-view source for the dashboard <img> player. Polls Frigate's
   * per-camera `latest.jpg` (~2fps) and re-emits it as an MJPEG multipart
   * stream, so browsers need neither broker/camera credentials nor Docker
   * hostnames. Snapshots (not go2rtc restreams) deliberately: go2rtc pulls a
   * second source connection per viewer, which constrained sources (phone
   * apps with connection caps) refuse — and snapshots need zero per-camera
   * Frigate config, so every registered camera is watchable as-is.
   * Throws 400 when the camera is unknown, cross-site, or Frigate has no
   * frame yet — the player then offers retry instead of hanging.
   */
  async mjpegFrame(id: string, siteId?: string): Promise<{ cameraId: string; jpeg: Buffer }> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    const src = cam.frigateId || id;
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const snap = await fetch(`${base}/api/${encodeURIComponent(src)}/latest.jpg`, { signal: ctl.signal });
      if (!snap.ok) throw new Error(`frigate ${snap.status}`);
      const jpeg = Buffer.from(await snap.arrayBuffer());
      if (jpeg.length === 0) throw new Error('empty frame');
      clearTimeout(t);
      return { cameraId: id, jpeg };
    } catch (err) {
      clearTimeout(t);
      throw new BadRequestException(`live stream unavailable: ${(err as Error).message}`);
    }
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

  /** ONVIF stream discovery (06-api-spec §1.2); throws 400 when the device does not answer. */
  async discoverOnvif(device: OnvifDevice): Promise<{ rtspUrl: string; profileToken: string }> {
    try {
      return await discoverStreamUri(device);
    } catch (err) {
      throw new BadRequestException(`onvif discovery failed: ${(err as Error).message}`);
    }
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

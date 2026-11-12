import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Camera as CameraRow } from '@prisma/client';
import { redactRtsp } from '../common/secrets';
import { isUuid } from '../common/uuid';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { ptzRequest, discoverStreamUri, type OnvifDevice, type PtzAction } from './onvif-ptz';
import { encoderOptions, listEncoders, listProfiles, setEncoder, streamUri, type EncoderPatch } from './onvif-media';
import { siteForbidden } from '../tenant/tenant.module';
import { createNvrProvider } from '../nvr/nvr';
import type { NvrProvider, NvrTarget, SnapshotOptions } from '../nvr/nvr.types';
import { hasRedactedCredentials, normalizeStreamUrl, preflightStream, probeHttpResolution, validStreamUrl } from '../nvr/stream-utils';

// Re-exported for existing callers/tests; the implementations live in the NVR
// layer so both the Frigate and LightNVR drivers share one validation surface.
export { digestAuthHeader, hasRedactedCredentials, jpegSize, normalizeStreamUrl, preflightStream, probeHttpResolution, validStreamUrl } from '../nvr/stream-utils';

/**
 * UI provisioning: the backend owns exactly the marked managed section
 * of frigate.yml (see the sentinel-managed-begin/end markers) and restarts
 * Frigate through its API. Frigate's own /api/config/save must NEVER be used:
 * it rewrites the whole file as single-line JSON, destroys every comment, and
 * writes an MQTT password placeholder that breaks auth on the next restart.
 */
const MANAGED_BEGIN = 'sentinel-managed-begin';
const MANAGED_END = 'sentinel-managed-end';
const FRIGATE_KEY_RE = /^[a-z0-9_]{1,100}$/;
/** Shared live-frame TTL. Viewers poll at 150ms, so a slightly shorter window
 * collapses every viewer onto one upstream fetch without adding visible lag. */
const FRAME_CACHE_MS = 100;

/** Live-view quality levels. Resolution caps bandwidth; JPEG quality trims
 * the rest. Frigate applies both to latest.jpg on demand. */
export type LiveQuality = 'low' | 'medium' | 'high';
export const LIVE_QUALITY: Record<LiveQuality, { height?: number; quality: number }> = {
  low: { height: 360, quality: 55 },
  medium: { height: 720, quality: 75 },
  high: { quality: 90 },
};

export function liveQuality(value: string | undefined): LiveQuality {
  return value === 'low' || value === 'medium' || value === 'high' ? value : 'high';
}

/** input_args tuned per transport: HTTP(S) is MJPEG (independent frames, no
 * -rtsp_transport — Frigate injects it by default and it kills HTTP inputs);
 * RTSP gets TCP + a 60s window (long GOP/keyframe waits) + wallclock
 * timestamps (broken 90k-tbn DTS from phone encoders). */
export function frigateInputArgs(streamUrl: string): string {
  if (/^https?:\/\//i.test(streamUrl)) {
    return '-avoid_negative_ts make_zero -fflags +genpts+discardcorrupt -timeout 5000000 -use_wallclock_as_timestamps 1';
  }
  return '-rtsp_transport tcp -avoid_negative_ts make_zero -fflags +genpts+igndts+discardcorrupt -timeout 60000000 -use_wallclock_as_timestamps 1';
}

/** Epoch seconds from an ISO timestamp or a numeric string; fallback when unparseable. */
function parseEpoch(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  const d = Date.parse(value);
  return Number.isFinite(d) ? Math.floor(d / 1000) : fallback;
}

/** Display name → Frigate key: lowercase, every non [a-z0-9] run becomes one
 * underscore (spaces, hyphens, accents), trimmed. Keys must match
 * FRIGATE_KEY_RE or provisioning refuses them — sanitize here so a name like
 * "test-mjpeg" just works instead of creating a dead row. */
export function frigateSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'cam';
}
/** Render one managed camera block (mapping body for a key nested under
 * `cameras:` — no base indent; upsertManagedCamera indents on insert).
 * Pure for testing; the `yaml` package guarantees valid output. */
export function renderFrigateCamera(
  key: string,
  streamUrl: string,
  width?: number | null,
  height?: number | null,
  retentionDays?: number | null,
): string {
  const w = Number.isInteger(width) && (width as number) > 0 && (width as number) <= 7680 ? width : 1280;
  const h = Number.isInteger(height) && (height as number) > 0 && (height as number) <= 4320 ? height : 720;
  // Frigate 0.12+ disables recording unless asked, so the `record` role alone
  // produces no footage and playback/clip/retention stay empty. Frigate 0.18
  // keeps continuous retention in `record.continuous.days`.
  const days = Number.isInteger(retentionDays) && (retentionDays as number) > 0 ? Math.min(retentionDays as number, 365) : 90;
  const block = {
    ffmpeg: {
      input_args: frigateInputArgs(streamUrl),
      inputs: [{ path: streamUrl, roles: ['detect', 'record'] }],
    },
    detect: { width: w, height: h },
    record: { enabled: true, continuous: { days } },
  };
  return `${key}:\n${stringifyYaml(block)
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => `  ${l}`)
    .join('\n')}\n`;
}

/** Replace (or insert) one camera block inside the managed section. Pure. */
export function upsertManagedCamera(fileText: string, key: string, block: string): string {
  const lines = fileText.split('\n');
  const bi = lines.findIndex((l) => l.includes(MANAGED_BEGIN));
  const ei = lines.findIndex((l) => l.includes(MANAGED_END));
  if (bi === -1 || ei === -1 || ei <= bi) throw new Error('frigate config has no managed section');
  const head = lines.slice(0, bi + 1);
  const tail = lines.slice(ei);
  const body = lines.slice(bi + 1, ei);
  const out: string[] = [];
  let i = 0;
  let replaced = false;
  // Managed blocks sit between the markers, which are indented under
  // `cameras:` — so the block itself must be indented one level.
  const indented = block
    .trimEnd()
    .split('\n')
    .map((l) => (l.trim() === '' ? '' : `  ${l}`))
    .join('\n');
  while (i < body.length) {
    // Indented match for managed blocks; column-0 tolerated for blocks
    // written before the indent fix (replaced in place, correctly indented).
    if (body[i] === `  ${key}:` || body[i] === `${key}:`) {
      if (!replaced) out.push(indented);
      replaced = true;
      i += 1;
      while (i < body.length && (body[i].startsWith(' ') || body[i].trim() === '')) i += 1;
    } else {
      out.push(body[i]);
      i += 1;
    }
  }
  if (!replaced) {
    if (out.length > 0 && out[out.length - 1].trim() !== '') out.push('');
    out.push(indented);
  }
  return [...head, ...out, ...tail].join('\n');
}

/** Remove one camera block from the managed section. Pure. */
export function removeManagedCamera(fileText: string, key: string): string {
  const lines = fileText.split('\n');
  const bi = lines.findIndex((l) => l.includes(MANAGED_BEGIN));
  const ei = lines.findIndex((l) => l.includes(MANAGED_END));
  if (bi === -1 || ei === -1 || ei <= bi) throw new Error('frigate config has no managed section');
  const head = lines.slice(0, bi + 1);
  const tail = lines.slice(ei);
  const body: string[] = [];
  let i = bi + 1;
  while (i < ei) {
    // Managed blocks are indented under `cameras:` (column-0 tolerated for
    // blocks written before the indent fix).
    if (lines[i] === `${key}:` || lines[i] === `  ${key}:`) {
      i += 1;
      while (i < ei && (lines[i].startsWith(' ') || lines[i].trim() === '')) i += 1;
    } else {
      body.push(lines[i]);
      i += 1;
    }
  }
  return [...head, ...body, ...tail].join('\n');
}

export interface Camera {
  id: string;
  name: string;
  frigateId: string;
  rtspUrl: string;
  sourceType: string;
  retentionDays: number;
  siteId?: string | null;
  /** Areas this camera belongs to (shared membership via camera_areas). */
  areaIds?: string[];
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

/** Stored source types age badly: rows created before inference all say
 * 'rtsp' even when the stream URL is an IP-Webcam-style HTTP/MJPEG feed.
 * The URL is the ground truth, so derive the label from it and only fall
 * back to the stored value when the URL says nothing. */
export function inferSourceType(url: string | null | undefined, stored?: string | null): string {
  const u = (url ?? '').trim();
  if (/^https?:\/\//i.test(u)) {
    return /mjpe?g|mjpg|video|stream|snapshot|\.jpe?g(\?|$)/i.test(u) ? 'mjpeg' : 'http';
  }
  if (/^rtsps?:\/\//i.test(u)) return 'rtsp';
  return stored || 'rtsp';
}

const toCamera = (e: CameraRow, areaIds: string[] = []): Camera => ({
  id: e.id,
  name: e.name,
  frigateId: e.frigateId,
  rtspUrl: e.rtspUrl ?? '',
  sourceType: inferSourceType(e.rtspUrl, e.sourceType),
  retentionDays: e.retentionDays,
  siteId: e.siteId,
  areaIds,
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
  /** Recorder driver chosen once from NVR_PROVIDER (frigate | lightnvr). */
  private readonly nvr: NvrProvider;
  /** Shared live-frame cache: N dashboard viewers cost ONE upstream poll per
   * frame window instead of N independent latest.jpg requests. */
  private readonly frameCache = new Map<string, { jpeg: Buffer; at: number }>();
  private readonly frameInflight = new Map<string, Promise<Buffer>>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {
    this.nvr = createNvrProvider();
  }

  /** Area ids for one camera (empty when unassigned). */
  private async areaIdsFor(cameraId: string): Promise<string[]> {
    if (!this.prisma) return [];
    return (await this.prisma.cameraArea.findMany({ where: { cameraId } })).map((m) => m.areaId);
  }

  async list(siteId?: string): Promise<Camera[]> {
    let all: Camera[];
    if (this.prisma) {
      const rows = await this.prisma.camera.findMany({ where: siteId ? { siteId } : {} });
      const links = rows.length
        ? await this.prisma.cameraArea.findMany({ where: { cameraId: { in: rows.map((r) => r.id) } } })
        : [];
      const byCam = new Map<string, string[]>();
      for (const m of links) {
        const list = byCam.get(m.cameraId) ?? [];
        list.push(m.areaId);
        byCam.set(m.cameraId, list);
      }
      all = rows.map((r) => toCamera(r, byCam.get(r.id) ?? []));
    } else {
      all = [...this.memory.values()]
        .filter((c) => !siteId || !c.siteId || c.siteId === siteId)
        .map((c) => ({ ...c, areaIds: c.areaIds ?? [] }));
    }
    const known = await this.nvrCameraKeys();
    return all.map((c) => ({ ...c, rtspUrl: redactRtsp(c.rtspUrl), inFrigate: known.includes(c.frigateId) }));
  }

  /**
   * Camera keys the recorder currently serves. Best-effort: unknown on any
   * failure, so the dashboard degrades to "not configured" instead of
   * breaking the list. Lets the UI tell the operator exactly why a camera
   * shows no picture (missing from the NVR configuration).
   */
  private async nvrCameraKeys(): Promise<string[]> {
    return (await this.nvr.cameraKeys()) ?? [];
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

  mintView(cameraId: string, siteId: string, sub: string, ttlSeconds = 600): { token: string; expiresIn: number } {
    const expiresIn = Math.max(60, Math.min(ttlSeconds, 6 * 3600));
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
    if (hasRedactedCredentials(dto.rtspUrl)) {
      throw new BadRequestException('stream URL contains redacted credentials (***) — re-enter the full URL including user:password');
    }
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
      cam = { ...dto, areaIds: [], id: dto.id ?? `cam_${Date.now()}` };
      this.memory.set(cam.id, cam);
    }
    // FR-API-03: provision into Frigate without manual config edits.
    // Best-effort and never fatal: a Frigate outage must not block onboarding.
    // Managed-section file provisioning + API restart (08-deployment.md §2).
    const provisioned = await this.provisionFrigate(cam, dto.rtspUrl);
    if (!provisioned.ok) this.log.warn(`frigate provisioning deferred for camera ${cam.id}: ${provisioned.reason}`);
    return { ...cam, rtspUrl: redactRtsp(cam.rtspUrl), provisioning: provisioned };
  }

  async update(id: string, dto: Partial<Camera> & { onvifPass?: string | null }, siteId?: string): Promise<Camera | null> {
    if (!isUuid(id)) return null;
    if (dto.rtspUrl && hasRedactedCredentials(dto.rtspUrl)) {
      throw new BadRequestException('stream URL contains redacted credentials (***) — re-enter the full URL including user:password');
    }
    // Area membership moved to the areas endpoints (many-to-many); a stale
    // areaId field on update is ignored, never applied.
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
        const updated = toCamera(row, await this.areaIdsFor(id));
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
    const next = { ...cur, ...dto, id, areaIds: cur.areaIds ?? [] };
    this.memory.set(id, next);
    return { ...next, rtspUrl: redactRtsp(next.rtspUrl) };
  }

  /**
   * Manual reconnect: re-run provisioning for an existing row with its stored
   * URL (covers phones that came back online, IP changes fixed via edit, or
   * an earlier provisioning attempt that deferred). Never throws for
   * provisioning failures — they come back as {ok:false, reason}.
   */
  async reprovision(id: string, siteId?: string): Promise<Camera & { provisioning: { ok: boolean; reason: string } }> {
    if (!isUuid(id)) throw new BadRequestException('unknown camera');
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    const stored = this.prisma
      ? ((await this.prisma.camera.findUnique({ where: { id } }))?.rtspUrl ?? '')
      : (this.memory.get(id)?.rtspUrl ?? '');
    if (!stored || hasRedactedCredentials(stored)) {
      return { ...cam, provisioning: { ok: false, reason: 'stored URL is missing or holds redacted credentials (***) — edit the camera and re-enter the full URL, then retry' } };
    }
    const provisioned = await this.provisionFrigate({ ...cam, rtspUrl: stored }, stored);
    if (!provisioned.ok) this.log.warn(`frigate reprovision deferred for camera ${id}: ${provisioned.reason}`);
    return { ...cam, rtspUrl: redactRtsp(stored), provisioning: provisioned };
  }

  async remove(id: string, siteId?: string): Promise<{ id: string; deleted: boolean }> {
    // Deletes the Sentinel-side registration only — never Frigate recordings.
    // Dependent Sentinel rows (bookmarks, notification log, detection events)
    // reference cameras with NO ACTION foreign keys, so they must go first;
    // otherwise the camera delete throws P2003, the row survives, and the UI
    // reports success while nothing was deleted. Sequential, not $transaction:
    // site-scoped requests already run inside the ambient TenantInterceptor
    // transaction (whose client exposes no $transaction), and each step is
    // idempotent on retry.
    if (!isUuid(id)) return { id, deleted: false };
    let frigateId = '';
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      if (!row) return { id, deleted: false };
      if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
      frigateId = row.frigateId;
      await this.prisma.recordingBookmark.deleteMany({ where: { cameraId: id } });
      await this.prisma.notification.deleteMany({ where: { cameraId: id } });
      await this.prisma.persistedEvent.deleteMany({ where: { cameraId: id } });
      await this.prisma.camera.delete({ where: { id } });
    } else {
      const cur = this.memory.get(id);
      if (!cur) return { id, deleted: false };
      if (siteId && cur.siteId && cur.siteId !== siteId) siteForbidden();
      frigateId = cur.frigateId;
      this.memory.delete(id);
    }
    // Best-effort Frigate deprovision: the row delete above already succeeded.
    if (frigateId) await this.deprovisionFrigate(frigateId);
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
    const cam: Camera = { id: `cam_${Date.now()}_${this.memory.size}`, name: frigateId, frigateId, rtspUrl: '', sourceType: 'auto', retentionDays: 90, siteId: siteId ?? null, areaIds: [] };
    this.memory.set(cam.id, cam);
    return cam.id;
  }

  async findById(id: string): Promise<Camera | null> {
    if (!isUuid(id)) return null;
    if (this.prisma) {
      const row = await this.prisma.camera.findUnique({ where: { id } });
      return row ? toCamera(row, await this.areaIdsFor(id)) : null;
    }
    const cur = this.memory.get(id);
    return cur ? { ...cur, areaIds: cur.areaIds ?? [] } : null;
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
  async mjpegFrame(id: string, siteId?: string, opts?: SnapshotOptions): Promise<{ cameraId: string; jpeg: Buffer }> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return { cameraId: id, jpeg: await this.nvrSnapshot(cam.frigateId || id, opts) };
  }

  /** Validate once, then hand back the Frigate camera key: the stream loop
   * re-uses it instead of re-querying the camera (and its areas) per frame,
   * which was the real live-view latency. `sourceHeight` lets the caller
   * avoid upscaling a 480p camera to a requested 720p frame. */
  async mjpegTarget(id: string, siteId?: string): Promise<{ key: string; sourceHeight: number | null }> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return { key: cam.frigateId || id, sourceHeight: cam.height ?? null };
  }

  /** Hot path for an already-authorized stream: no DB work. Returns null on a
   * transient failure so the loop just skips the frame.
   *
   * The cache is what makes live view scale: every dashboard viewer polls at
   * 150ms, and without it N viewers means N upstream NVR polls per window. A
   * short TTL collapses them into one fetch, and inflight dedupe covers the
   * window before the first frame lands. */
  async mjpegSnapshot(frigateKey: string, opts: SnapshotOptions = {}): Promise<Buffer | null> {
    try {
      const cacheKey = `${frigateKey}|${opts.height ?? ''}|${opts.quality ?? ''}`;
      const cached = this.frameCache.get(cacheKey);
      if (cached && Date.now() - cached.at < FRAME_CACHE_MS) return cached.jpeg;
      let inflight = this.frameInflight.get(cacheKey);
      if (!inflight) {
        inflight = this.nvr
          .snapshot(frigateKey, opts)
          .then((jpeg) => {
            this.frameCache.set(cacheKey, { jpeg, at: Date.now() });
            return jpeg;
          })
          .finally(() => this.frameInflight.delete(cacheKey));
        this.frameInflight.set(cacheKey, inflight);
      }
      return await inflight;
    } catch {
      return null;
    }
  }

  private async nvrSnapshot(frigateKey: string, opts?: SnapshotOptions): Promise<Buffer> {
    try {
      return await this.nvr.snapshot(frigateKey, opts);
    } catch (err) {
      throw new BadRequestException(`live stream unavailable: ${(err as Error).message}`);
    }
  }

  /** Fetch an NVR-hosted media path (event snapshots, face crops). */
  async nvrMedia(pathOrUrl: string): Promise<Buffer> {
    return this.nvr.fetchMedia(pathOrUrl);
  }

  /** Frigate camera key for playback/audio (the Sentinel id is not a Frigate name). */
  private async frigateKeyFor(id: string, siteId?: string): Promise<string> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return cam.frigateId || id;
  }

  /**
   * FR-API-04: segments Frigate actually recorded for [from, to), normalized
   * to ISO times for the dashboard timeline. Frigate is the source of truth;
   * Sentinel never copies or re-encodes footage.
   */
  async recordings(id: string, from: string, to: string, siteId?: string) {
    const key = await this.frigateKeyFor(id, siteId);
    const after = parseEpoch(from, Math.floor(Date.now() / 1000) - 3600);
    const before = parseEpoch(to, Math.floor(Date.now() / 1000));
    try {
      const segments = await this.nvr.recordings(key, after, before);
      return {
        cameraId: id,
        provider: this.nvr.id,
        from: new Date(after * 1000).toISOString(),
        to: new Date(before * 1000).toISOString(),
        segments,
      };
    } catch (err) {
      throw new BadRequestException(`recordings unavailable: ${(err as Error).message}`);
    }
  }

  /** Drive a PTZ-capable ONVIF camera (06-api-spec §1.2); throws 400 without ONVIF details. */
  async ptz(id: string, action: PtzAction, opts: { preset?: string; speed?: number } = {}, siteId?: string): Promise<{ cameraId: string; action: PtzAction }> {
    const actions: PtzAction[] = ['up', 'down', 'left', 'right', 'zoomIn', 'zoomOut', 'stop', 'preset'];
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

  /** ONVIF control plane for one camera row. When no dedicated ONVIF host was
   * saved, derive it from the stream URL — for IP Webcam and most cheap
   * cameras the ONVIF service answers on the same host/port as the stream,
   * with the same credentials, so the media card works without a second
   * manual configuration. Explicit settings always win; stream credentials
   * still fill in whatever the operator did not re-enter. */
  private async onvifDeviceFor(id: string, siteId?: string): Promise<OnvifDevice> {
    if (!this.prisma) throw new BadRequestException('onvif media requires Postgres-backed camera records');
    const row = await this.prisma.camera.findUnique({ where: { id } });
    if (!row) throw new BadRequestException('unknown camera');
    if (siteId && row.siteId && row.siteId !== siteId) siteForbidden();
    let fromUrl: OnvifDevice | null = null;
    try {
      const parsed = new URL(row.rtspUrl ?? '');
      if (parsed.hostname) {
        fromUrl = {
          host: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : undefined,
          username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
          password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        };
      }
    } catch {
      fromUrl = null;
    }
    if (row.onvifHost) {
      return {
        host: row.onvifHost,
        port: row.onvifPort ?? fromUrl?.port,
        username: row.onvifUser ?? fromUrl?.username,
        password: row.onvifPass ?? fromUrl?.password,
      };
    }
    if (!fromUrl) throw new BadRequestException('camera has no stream URL to derive ONVIF access from — set the ONVIF host explicitly');
    return fromUrl;
  }

  /** Media profiles + encoder settings: everything needed to choose live and
   * recorded video quality without hand-editing camera firmware. */
  async onvifProfiles(id: string, siteId?: string) {
    const device = await this.onvifDeviceFor(id, siteId);
    try {
      const [profiles, encoders] = await Promise.all([listProfiles(device), listEncoders(device)]);
      return { cameraId: id, profiles, encoders };
    } catch (err) {
      throw new BadRequestException(`onvif media query failed: ${(err as Error).message}`);
    }
  }

  /** Adopt a profile's RTSP stream as this camera's source. Frigate records
   * that stream as-is, so this is also the recording-quality choice. */
  async onvifApplyProfile(id: string, profileToken: string, siteId?: string) {
    const device = await this.onvifDeviceFor(id, siteId);
    let url: string;
    try {
      url = await streamUri(device, profileToken);
    } catch (err) {
      throw new BadRequestException(`onvif stream selection failed: ${(err as Error).message}`);
    }
    const updated = await this.update(id, { rtspUrl: url, sourceType: inferSourceType(url) }, siteId);
    if (!updated) throw new BadRequestException('camera update failed');
    return updated;
  }

  /** Legal values for one encoder — drives the settings dropdowns. */
  async onvifEncoderOptions(id: string, encoderToken: string, siteId?: string) {
    const device = await this.onvifDeviceFor(id, siteId);
    try {
      return { cameraId: id, ...(await encoderOptions(device, encoderToken)) };
    } catch (err) {
      throw new BadRequestException(`onvif encoder options failed: ${(err as Error).message}`);
    }
  }

  /** Change encoder quality/fps/bitrate/resolution on the device itself. */
  async onvifSetEncoder(id: string, encoderToken: string, patch: EncoderPatch, siteId?: string) {
    const device = await this.onvifDeviceFor(id, siteId);
    try {
      const encoders = await setEncoder(device, encoderToken, patch);
      return { cameraId: id, encoders };
    } catch (err) {
      throw new BadRequestException(`onvif encoder update failed: ${(err as Error).message}`);
    }
  }

  async storageEstimate(id: string) {    const cam = await this.findById(id);
    const retentionDays = cam?.retentionDays ?? 90;
    const { kbps, assumed } = effectiveBitrateKbps(cam ?? {});
    const estimatedGb = estimateStorageGb(kbps, retentionDays);
    return { cameraId: id, retentionDays, bitrateKbps: kbps, bitrateAssumed: assumed, dailyGb: estimateStorageGb(kbps, 1), estimatedGb };
  }

  private frigateBase(): string {
    return process.env.FRIGATE_URL ?? 'http://frigate:5000';
  }

  /** Map a validated /vod wildcard path onto the provider's playback tree.
   *  Frigate accepts HLS paths under its camera key; LightNVR accepts
   *  `recording/<id>` (the provider verifies ownership). */
  async playbackTarget(id: string, path: string, siteId?: string): Promise<NvrTarget> {
    const key = await this.frigateKeyFor(id, siteId);
    return this.nvr.playbackTarget(key, path);
  }

  /** Real stream URL (with credentials) for the opt-in live audio relay. */
  async audioSource(id: string, siteId?: string): Promise<{ url: string; key: string }> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    if (!validStreamUrl(cam.rtspUrl)) throw new BadRequestException('camera has no usable stream URL');
    return { url: cam.rtspUrl, key: cam.frigateId || id };
  }

  /** Provider's on-demand/segment MP4 export for a range (download/evidence clip). */
  async clipTarget(id: string, start: string, end: string, siteId?: string): Promise<NvrTarget> {
    const key = await this.frigateKeyFor(id, siteId);
    const s = parseEpoch(start, NaN);
    const e = parseEpoch(end, NaN);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw new BadRequestException('start/end must be a valid ascending time range');
    if (e - s > 6 * 3600) throw new BadRequestException('clip range is limited to 6 hours');
    return this.nvr.clipTarget(key, s, e);
  }

  private frigateConfigPath(): string | null {
    const p = process.env.FRIGATE_CONFIG_PATH ?? '';
    return p && existsSync(p) ? p : null;
  }

  private async frigateStats(): Promise<Record<string, { camera_fps?: number }> | null> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(`${this.frigateBase()}/api/stats`, { signal: ctl.signal });
      if (!res.ok) return null;
      const body = (await res.json()) as { cameras?: Record<string, { camera_fps?: number }> };
      return body.cameras ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  /** POST /api/restart stops the Frigate container; the compose
   * `restart: unless-stopped` policy brings it back. Raw body (no JSON
   * content-type): with one, FastAPI parses the body to dict and the handler
   * crashes calling .decode() on it. */
  private async frigateRestart(): Promise<boolean> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch(`${this.frigateBase()}/api/restart`, { method: 'POST', signal: ctl.signal });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  }

  private async waitForCamera(key: string, present: boolean, timeoutMs = 150000): Promise<boolean> {
    const start = Date.now();
    for (;;) {
      const cams = await this.frigateStats();
      if (cams && present === (key in cams)) return true;
      if (Date.now() - start > timeoutMs) return false;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  /** Wait until a configured camera actually produces frames (fps > 0), not
   * merely appears in stats. Presence without frames is the classic broken
   * state (dead URL, starved connection) — callers roll that back. */
  private async waitForFrames(key: string, timeoutMs = 150000): Promise<boolean> {
    const start = Date.now();
    for (;;) {
      const cams = await this.frigateStats();
      if (cams && (cams[key]?.camera_fps ?? 0) > 0) return true;
      if (Date.now() - start > timeoutMs) return false;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  /** Stream identities already consumed by other Frigate cameras (live
   * config), RTSP only: phone apps serve a single RTSP session per stream and
   * silently starve duplicates (EOF / zero frames). MJPEG tolerates multiple
   * consumers (independent JPEGs per connection), so it is never blocked. */
  private async duplicateStreamUrl(key: string, streamUrl: string): Promise<string | null> {
    if (!streamUrl.toLowerCase().startsWith('rtsp:')) return null;
    const want = normalizeStreamUrl(streamUrl);
    if (!want) return null;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(`${this.frigateBase()}/api/config`, { signal: ctl.signal });
      if (!res.ok) return null;
      const cfg = (await res.json()) as { cameras?: Record<string, { ffmpeg?: { inputs?: Array<{ path?: string }> } }> };
      for (const [name, cam] of Object.entries(cfg.cameras ?? {})) {
        if (name === key) continue;
        for (const input of cam.ffmpeg?.inputs ?? []) {
          if (input.path && normalizeStreamUrl(input.path) === want) return name;
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  /**
   * Full UI provisioning: validate → preflight → duplicate check → write
   * managed section → parse-check → restart Frigate → wait for FRAMES (not
   * just presence). A camera that never produces frames is rolled back
   * (block removed + restart) so Frigate never keeps a broken entry.
   * Best-effort and never fatal (FR-API-03 contract): every failure mode
   * returns {ok:false, reason} so onboarding still succeeds.
   */
  private async provisionFrigate(cam: Camera, rtspUrl: string): Promise<{ ok: boolean; reason: string }> {
    if (!FRIGATE_KEY_RE.test(cam.frigateId)) return { ok: false, reason: `unsupported camera key "${cam.frigateId}" (a-z, 0-9, _) — add it to the NVR by hand` };
    if (!validStreamUrl(rtspUrl)) return { ok: false, reason: 'stream URL must be http(s) or rtsp without spaces/quotes — add it to the NVR by hand' };
    const preflight = await preflightStream(rtspUrl);
    if (!preflight.ok) return { ok: false, reason: `pre-flight failed: ${preflight.reason} — not touching the NVR` };
    // LightNVR has a real camera API: no file rewrite, no restart, and its own
    // duplicate/status checks. Frigate keeps the managed-file path below.
    if (this.nvr.provision) {
      return this.nvr.provision({
        key: cam.frigateId,
        streamUrl: rtspUrl,
        width: cam.width,
        height: cam.height,
        fps: cam.fps,
        retentionDays: cam.retentionDays,
      });
    }
    const dupe = await this.duplicateStreamUrl(cam.frigateId, rtspUrl);
    if (dupe) return { ok: false, reason: `that exact stream is already used by "${dupe}" — a second consumer gets no frames (source-side limit). Point this camera at a different stream (e.g. the MJPEG URL alongside an RTSP one).` };
    const cfgPath = this.frigateConfigPath();
    if (!cfgPath) return { ok: false, reason: 'frigate config not mounted (see 08-deployment.md §2) — add it to frigate.yml by hand' };
    let original: string;
    try {
      original = readFileSync(cfgPath, 'utf8');
    } catch (err) {
      return { ok: false, reason: `cannot read frigate config: ${(err as Error).message}` };
    }
    let next: string;
    try {
      // Detect buffers sized to the REAL stream, never upscaled: a 640x480
      // source fed to a 1280x720 detect buffer costs ~3x the frame memory and
      // adds no detail. Explicit camera width/height (operator override) wins;
      // otherwise probe the stream, and fall back to 1280x720 if unknowable.
      let w = cam.width ?? null;
      let h = cam.height ?? null;
      if (!w || !h) {
        const probed = /^https?:/i.test(rtspUrl) ? await probeHttpResolution(rtspUrl) : null;
        if (probed) {
          w = probed.width;
          h = probed.height;
          this.log.log(`camera ${cam.frigateId}: source is ${probed.width}x${probed.height}, detect buffers sized to match`);
        }
      }
      next = upsertManagedCamera(original, cam.frigateId, renderFrigateCamera(cam.frigateId, rtspUrl, w, h, cam.retentionDays));
      parseYaml(next);
    } catch (err) {
      return { ok: false, reason: `refusing to write invalid frigate config: ${(err as Error).message}` };
    }
    try {
      writeFileSync(cfgPath, next);
    } catch (err) {
      return { ok: false, reason: `cannot write frigate config: ${(err as Error).message}` };
    }
    const rollback = async (reason: string) => {
      try {
        writeFileSync(cfgPath, original);
      } catch {
        /* keep the precise reason, not the disk error */
      }
      await this.frigateRestart();
      return { ok: false, reason };
    };
    if (!(await this.frigateRestart())) {
      return rollback('frigate restart refused — config change reverted, retry from the cameras page');
    }
    if (await this.waitForFrames(cam.frigateId)) {
      return { ok: true, reason: 'provisioned — Frigate restarted, picture is live' };
    }
    return rollback(`no frames from the stream within the timeout — change reverted so Frigate stays clean (${preflight.reason})`);
  }

  /**
   * Remove a managed block on Sentinel-row delete (best-effort like create:
   * the row delete proceeds regardless). Unknown keys and unmanaged (hand
   * file) cameras are left alone — file truth wins for those.
   */
  private async deprovisionFrigate(frigateId: string): Promise<void> {
    if (this.nvr.deprovision) {
      try {
        await this.nvr.deprovision(frigateId);
      } catch (err) {
        this.log.warn(`NVR deprovision skipped for ${frigateId}: ${(err as Error).message}`);
      }
      return;
    }
    if (!FRIGATE_KEY_RE.test(frigateId)) return;
    const cfgPath = this.frigateConfigPath();
    if (!cfgPath) return;
    let original: string;
    try {
      original = readFileSync(cfgPath, 'utf8');
    } catch (err) {
      this.log.warn(`frigate deprovision skipped for ${frigateId}: ${(err as Error).message}`);
      return;
    }
    let next: string;
    try {
      next = removeManagedCamera(original, frigateId);
      parseYaml(next);
    } catch (err) {
      this.log.warn(`frigate deprovision skipped for ${frigateId}: ${(err as Error).message}`);
      return;
    }
    if (next === original) return;
    try {
      writeFileSync(cfgPath, next);
    } catch (err) {
      this.log.warn(`frigate deprovision skipped for ${frigateId}: ${(err as Error).message}`);
      return;
    }
    if (await this.frigateRestart()) await this.waitForCamera(frigateId, false);
  }
}

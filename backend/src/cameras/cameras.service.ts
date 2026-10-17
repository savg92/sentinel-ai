import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { Socket } from 'net';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Camera as CameraRow } from '@prisma/client';
import { redactRtsp } from '../common/secrets';
import { isUuid } from '../common/uuid';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { ptzRequest, discoverStreamUri, type OnvifDevice, type PtzAction } from './onvif-ptz';
import { siteForbidden } from '../tenant/tenant.module';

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
const STREAM_URL_RE = /^(rtsp|http|https):\/\/[^\s"'`$&|<>]{1,500}$/;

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

/** The list/detail endpoints serialize credentials redacted (`***`). If that
 * redacted form is ever submitted back (e.g. saving an edit form prefilled
 * with it), the literal stars would be stored and provisioned. Reject loudly
 * instead of bricking the camera — 400, never silent. */
export function hasRedactedCredentials(u: string): boolean {
  return u.includes('***');
}

/** Canonical stream identity for duplicate detection: scheme + host + port +
 * path, lowercased, credentials and query stripped. Two cameras on the same
 * identity make the source serve it twice — phone apps silently starve the
 * second consumer (EOF / no frames), so provisioning refuses it outright. */
export function normalizeStreamUrl(u: string): string | null {
  try {
    const p = new URL(u);
    if (!['rtsp:', 'http:', 'https:'].includes(p.protocol) || !p.hostname) return null;
    const port = p.port || (p.protocol === 'rtsp:' ? '554' : p.protocol === 'https:' ? '443' : '80');
    return `${p.protocol}//${p.hostname.toLowerCase()}:${port}${p.pathname.toLowerCase()}`;
  } catch {
    return null;
  }
}

/** RFC 2617 Digest response (qop=auth). IP Webcam serves RTSP Digest-only:
 * preemptive Basic makes it hang up, so challenge-response is mandatory. */
export function digestAuthHeader(
  username: string,
  password: string,
  method: string,
  uri: string,
  realm: string,
  nonce: string,
  qop = 'auth',
  nc = '00000001',
  cnonce = randomBytes(8).toString('hex'),
): string {
  const md5 = (s: string) => createHash('md5').update(s).digest('hex');
  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
  return `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}", qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
}

function parseChallenge(header: string): { realm: string; nonce: string; qop: string } | null {
  const realm = header.match(/realm="([^"]+)"/)?.[1];
  const nonce = header.match(/nonce="([^"]+)"/)?.[1];
  const qop = header.match(/qop=(?:"([^"]+)"|([^,\s]+))/)?.[1] ?? header.match(/qop=(?:"([^"]+)"|([^,\s]+))/)?.[2] ?? 'auth';
  if (!realm || !nonce) return null;
  return { realm, nonce, qop: qop.split(',')[0].trim() || 'auth' };
}

/** Preflight a stream BEFORE touching Frigate config: TCP reachability plus
 * a protocol handshake (HTTP ranged GET / RTSP OPTIONS+DESCRIBE with Digest
 * challenge-response). Definite negatives fail closed with a reason;
 * unexpected errors fail open (proceed) so a quirky-but-working camera is
 * never blocked. */
export async function preflightStream(streamUrl: string, timeoutMs = 8000): Promise<{ ok: boolean; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(streamUrl);
  } catch {
    return { ok: false, reason: 'stream URL is not a valid URL' };
  }
  const host = parsed.hostname;
  const port = Number(parsed.port) || (parsed.protocol === 'rtsp:' ? 554 : parsed.protocol === 'https:' ? 443 : 80);
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(streamUrl, { headers: { Range: 'bytes=0-1023' }, signal: ctl.signal });
      if (res.status === 401 || res.status === 403) return { ok: false, reason: 'camera demands different credentials (HTTP 401/403) — check user:password' };
      if (res.status >= 400 && res.status !== 416) return { ok: false, reason: `camera answered HTTP ${res.status} — check the URL` };
      try {
        await res.arrayBuffer();
      } catch {
        /* body aborted on purpose after headers */
      }
      return { ok: true, reason: 'reachable' };
    } catch (err) {
      return { ok: false, reason: `camera unreachable at ${host}:${port} (${(err as Error).message})` };
    } finally {
      clearTimeout(t);
    }
  }
  if (parsed.protocol === 'rtsp:') {
    return new Promise((resolve) => {
      const sock = new Socket();
      let done = false;
      let buf = '';
      let stage: 'options' | 'describe' | 'auth' = 'options';
      const finish = (r: { ok: boolean; reason: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          sock.destroy();
        } catch {
          /* already gone */
        }
        resolve(r);
      };
      const timer = setTimeout(() => finish({ ok: false, reason: `camera unreachable at ${host}:${port} (RTSP timeout)` }), timeoutMs);
      const user = decodeURIComponent(parsed.username);
      const pass = decodeURIComponent(parsed.password);
      // ffmpeg-style: absolute credential-less URI in the request line AND
      // the Digest uri (path-only gets a 401), no preemptive auth (hangs
      // Digest-only servers), no Accept games.
      const target = `${parsed.protocol}//${host}:${port}${parsed.pathname}${parsed.search}`;
      const statusOf = () => Number(buf.match(/RTSP\/1\.0 (\d{3})/)?.[1] ?? 0);
      const complete = () => /RTSP\/1\.0 \d{3}/.test(buf) && buf.includes('\r\n\r\n');
      sock.on('data', (chunk: Buffer) => {
        buf += chunk.toString('latin1');
        if (!complete()) return;
        const code = statusOf();
        if (stage === 'options') {
          if (code >= 400 && code !== 401) return finish({ ok: false, reason: `camera answered RTSP ${code} to OPTIONS — check host/port` });
          stage = 'describe';
          buf = '';
          sock.write(`DESCRIBE ${target} RTSP/1.0\r\nCSeq: 2\r\nAccept: application/sdp\r\n\r\n`);
        } else if (stage === 'describe') {
          if (code === 401) {
            const www = buf.match(/WWW-Authenticate: Digest ([^\r\n]+)/i)?.[1] ?? '';
            const chal = parseChallenge(www);
            if (!chal || user === '') {
              return finish({ ok: false, reason: 'camera demands RTSP credentials (401) — check user:password' });
            }
            stage = 'auth';
            buf = '';
            const header = digestAuthHeader(user, pass, 'DESCRIBE', target, chal.realm, chal.nonce, chal.qop);
            sock.write(`DESCRIBE ${target} RTSP/1.0\r\nCSeq: 3\r\nAccept: application/sdp\r\nAuthorization: ${header}\r\n\r\n`);
          } else if (code === 404) {
            return finish({ ok: false, reason: 'no such stream on the camera (RTSP 404) — check the path' });
          } else if (code >= 400) {
            return finish({ ok: false, reason: `camera answered RTSP ${code} to DESCRIBE — check the path` });
          } else if (/^m=video/m.test(buf)) {
            return finish({ ok: true, reason: 'reachable, video track present' });
          } else {
            return finish({ ok: true, reason: 'reachable' });
          }
        } else {
          if (code === 401) return finish({ ok: false, reason: 'camera rejected the credentials (RTSP 401) — check user:password' });
          if (code === 404) return finish({ ok: false, reason: 'no such stream on the camera (RTSP 404) — check the path' });
          if (code >= 400) return finish({ ok: false, reason: `camera answered RTSP ${code} to DESCRIBE — check the path` });
          if (/^m=video/m.test(buf)) return finish({ ok: true, reason: 'reachable, video track present' });
          return finish({ ok: true, reason: 'reachable' });
        }
      });
      sock.on('error', (err: Error) => finish({ ok: false, reason: `camera unreachable at ${host}:${port} (${err.message})` }));
      sock.on('close', () => finish({ ok: false, reason: `camera closed the connection at ${host}:${port} — it may cap concurrent consumers` }));
      sock.connect(port, host, () => {
        // No preemptive auth: Digest-only servers (IP Webcam) hang up on it.
        sock.write('OPTIONS * RTSP/1.0\r\nCSeq: 1\r\n\r\n');
      });
    });
  }
  return { ok: false, reason: `unsupported scheme ${parsed.protocol}` };
}

/** Dimensions from a JPEG SOFn header (baseline/progressive/others): the
 * frame height and width live right after the marker. Used to size Frigate's
 * detect buffers to what the camera actually sends — upscaling a 640x480
 * source to 1280x720 costs ~3x the frame memory and adds no detail. */
export function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let i = 2; // SOI
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    // SOF0..SOF15 except DHT(c4), JPG(c8) and DAC(cc) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

/** Best-effort source resolution for http(s) MJPEG cameras: read the first
 * chunk of the stream and parse its JPEG header. Failures return null and the
 * caller falls back to the 1280x720 default — never blocks provisioning. */
export async function probeHttpResolution(streamUrl: string, timeoutMs = 6000): Promise<{ width: number; height: number } | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(streamUrl, { headers: { Range: 'bytes=0-131071' }, signal: ctl.signal });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < 131072) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
      const joined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const size = jpegSize(joined);
      if (size) {
        try {
          await reader.cancel();
        } catch {
          /* stream already ended */
        }
        return size;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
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
/** Strict stream-URL gate: only fetchable schemes, RFC-3986-ish charset, no
 * whitespace/quotes/shell metacharacters (the URL lands in Frigate's ffmpeg
 * command line, so this is a command-injection boundary). */
export function validStreamUrl(u: string): boolean {
  if (!STREAM_URL_RE.test(u)) return false;
  try {
    const parsed = new URL(u);
    return !!parsed.hostname && ['rtsp:', 'http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/** Render one managed camera block (mapping body for a key nested under
 * `cameras:` — no base indent; upsertManagedCamera indents on insert).
 * Pure for testing; the `yaml` package guarantees valid output. */
export function renderFrigateCamera(key: string, streamUrl: string, width?: number | null, height?: number | null): string {
  const w = Number.isInteger(width) && (width as number) > 0 && (width as number) <= 7680 ? width : 1280;
  const h = Number.isInteger(height) && (height as number) > 0 && (height as number) <= 4320 ? height : 720;
  const block = {
    ffmpeg: {
      input_args: frigateInputArgs(streamUrl),
      inputs: [{ path: streamUrl, roles: ['detect', 'record'] }],
    },
    detect: { width: w, height: h },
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

const toCamera = (e: CameraRow, areaIds: string[] = []): Camera => ({
  id: e.id,
  name: e.name,
  frigateId: e.frigateId,
  rtspUrl: e.rtspUrl ?? '',
  sourceType: e.sourceType,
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

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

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
    const cams = await this.frigateStats();
    return Object.keys(cams ?? {});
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
  async mjpegFrame(id: string, siteId?: string): Promise<{ cameraId: string; jpeg: Buffer }> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return { cameraId: id, jpeg: await this.frigateSnapshot(cam.frigateId || id) };
  }

  /** Validate once, then hand back the Frigate camera key: the stream loop
   * re-uses it instead of re-querying the camera (and its areas) per frame,
   * which was the real live-view latency. */
  async mjpegStreamKey(id: string, siteId?: string): Promise<string> {
    const cam = await this.findById(id);
    if (!cam) throw new BadRequestException('unknown camera');
    if (siteId && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return cam.frigateId || id;
  }

  /** Hot path for an already-authorized stream: Frigate only, no DB work.
   * Returns null on a transient failure so the loop just skips the frame. */
  async mjpegSnapshot(frigateKey: string): Promise<Buffer | null> {
    try {
      return await this.frigateSnapshot(frigateKey);
    } catch {
      return null;
    }
  }

  private async frigateSnapshot(frigateKey: string): Promise<Buffer> {
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const snap = await fetch(`${base}/api/${encodeURIComponent(frigateKey)}/latest.jpg`, { signal: ctl.signal });
      if (!snap.ok) throw new Error(`frigate ${snap.status}`);
      const jpeg = Buffer.from(await snap.arrayBuffer());
      if (jpeg.length === 0) throw new Error('empty frame');
      clearTimeout(t);
      return jpeg;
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

  private frigateBase(): string {
    return process.env.FRIGATE_URL ?? 'http://frigate:5000';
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
    if (!FRIGATE_KEY_RE.test(cam.frigateId)) return { ok: false, reason: `unsupported frigate key "${cam.frigateId}" (a-z, 0-9, _) — add it to frigate.yml by hand` };
    if (!validStreamUrl(rtspUrl)) return { ok: false, reason: 'stream URL must be http(s) or rtsp without spaces/quotes — add it to frigate.yml by hand' };
    const preflight = await preflightStream(rtspUrl);
    if (!preflight.ok) return { ok: false, reason: `pre-flight failed: ${preflight.reason} — not touching Frigate` };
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
      next = upsertManagedCamera(original, cam.frigateId, renderFrigateCamera(cam.frigateId, rtspUrl, w, h));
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

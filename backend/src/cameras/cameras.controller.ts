import { BadRequestException, Body, Controller, Delete, Get, Logger, NotFoundException, Param, Post, Put, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn, type ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import type { Request } from 'express';
import type { Response } from 'express';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuditService } from '../audit/audit.module';
import { Public } from '../auth/jwt.guard';
import { redactRtsp } from '../common/secrets';
import { SiteId } from '../tenant/site-id';
import { RequireCapability, siteForbidden } from '../tenant/tenant.module';
import { CamerasService, inferSourceType, LIVE_QUALITY, liveQuality } from './cameras.service';
import { frigateSlug } from './cameras.service';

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

class EncoderDto {
  @IsInt() @Min(1) @IsOptional() quality?: number;
  @IsInt() @Min(1) @IsOptional() fps?: number;
  @IsInt() @Min(1) @IsOptional() bitrateKbps?: number;
  @IsInt() @Min(16) @IsOptional() width?: number;
  @IsInt() @Min(16) @IsOptional() height?: number;
}

class DiscoverDto {
  @IsString() host!: string;
  @IsInt() @Min(1) @IsOptional() port?: number;
  @IsString() @IsOptional() username?: string;
  @IsString() @IsOptional() password?: string;
}

/** Hard ceiling for re-encoded exports: 15 minutes is ~100-300 MB at the
 * camera bitrates seen here, versus multiple GB for the old raw 1h window. */
const EXPORT_MAX_SECONDS = 15 * 60;

function epochSeconds(value: string | undefined): number {
  if (!value) return NaN;
  const n = Number(value);
  if (Number.isFinite(n)) return n;
  return Math.floor(Date.parse(value) / 1000);
}

/**
 * HLS playlists name their children relative to themselves. The dashboard
 * fetches them from a different origin with a ?t= view token, so every URI
 * (segments, init map, nested playlist) is rewritten to an absolute backend
 * URL that still carries the token — otherwise hls.js loses it on the second
 * request and playback dies with a 403.
 */
export function rewritePlaylist(text: string, playlistUrl: string, origin: string, token: string): string {
  const suffix = `t=${encodeURIComponent(token)}`;
  const rewrite = (uri: string): string => {
    const resolved = new URL(uri, playlistUrl);
    const sep = resolved.search ? '&' : '?';
    return `${origin}${resolved.pathname}${resolved.search}${sep}${suffix}`;
  };
  return text
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${rewrite(uri)}"`);
      return rewrite(trimmed);
    })
    .join('\n');
}

interface TranscodeJob {
  id: string;
  /** Deterministic map key: camera + range, so playlist reloads reuse the job. */
  key: string;
  dir: string;
  playlist: string;
  startedAt: number;
  lastAccess: number;
  done: boolean;
  proc: ChildProcess;
}

/** HLS segments need a keyframe at every boundary; 2 s keeps start-up quick
 * without flooding the directory with tiny files. */
const TRANSCODE_SEGMENT_SECONDS = 2;
const TRANSCODE_MAX_JOBS = 4;
const TRANSCODE_START_TIMEOUT_MS = 45_000;
const TRANSCODE_JOB_TTL_MS = 60 * 60 * 1000;
/** A closed player stops requesting segments; kill ffmpeg instead of letting
 * it finish transcoding a range nobody is watching. */
const TRANSCODE_IDLE_MS = 60 * 1000;

@Controller('cameras')
export class CamerasController implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CamerasController.name);
  private readonly transcodeJobs = new Map<string, TranscodeJob>();
  private pruneTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly cameras: CamerasService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    // Idle cleanup must run even when nobody asks for another range; otherwise
    // a closed player leaves ffmpeg transcoding to the end of the range.
    this.pruneTimer = setInterval(() => this.pruneTranscodeJobs(), 30_000);
    this.pruneTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    for (const [key, job] of this.transcodeJobs) this.disposeTranscodeJob(key, job);
  }

  private async inSite(id: string, siteId: string) {
    const cam = await this.cameras.findById(id);
    if (cam && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return cam;
  }

  private disposeTranscodeJob(key: string, job: TranscodeJob) {
    this.transcodeJobs.delete(key);
    if (!job.done) job.proc.kill('SIGKILL');
    void rm(job.dir, { recursive: true, force: true }).catch(() => undefined);
  }

  private pruneTranscodeJobs() {
    const now = Date.now();
    for (const [key, job] of this.transcodeJobs) {
      if (now - job.startedAt > TRANSCODE_JOB_TTL_MS || now - job.lastAccess > TRANSCODE_IDLE_MS) {
        this.disposeTranscodeJob(key, job);
      }
    }
  }

  /** One ffmpeg per camera range, writing an event playlist the player can
   * start reading after the first segment. Browsers cannot play MJPEG in
   * MP4, and Frigate's HLS module refuses to remux it, so this is the
   * universal fallback for those recordings. */
  private async ensureTranscodeJob(id: string, s: number, e: number, siteId: string): Promise<TranscodeJob> {
    const key = `${id}:${s}:${e}`;
    this.pruneTranscodeJobs();
    const existing = this.transcodeJobs.get(key);
    if (existing) {
      existing.lastAccess = Date.now();
      return existing;
    }

    // Frigate serializes clip generation per camera, so a second range waits
    // behind the first (and the player sees an endless spinner). Only one
    // transcode per camera may run; switching ranges cancels the old one.
    for (const [otherKey, other] of this.transcodeJobs) {
      if (otherKey !== key && otherKey.startsWith(`${id}:`)) this.disposeTranscodeJob(otherKey, other);
    }
    while (this.transcodeJobs.size >= TRANSCODE_MAX_JOBS) {
      const oldest = [...this.transcodeJobs.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt)[0];
      if (!oldest) break;
      this.disposeTranscodeJob(oldest[0], oldest[1]);
    }

    const { upstream, headers } = await this.cameras.clipTarget(id, String(s), String(e), siteId);
    const dir = await mkdtemp(join(tmpdir(), 'sentinel-hls-'));
    const playlist = join(dir, 'index.m3u8');
    const headerArg = headers && Object.keys(headers).length
      ? ['-headers', `${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n`]
      : [];
    const proc = spawn(process.env.FFMPEG_PATH ?? 'ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      ...headerArg,
      '-i', upstream,
      '-map', '0:v:0',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '28',
      '-pix_fmt', 'yuv420p',
      '-force_key_frames', `expr:gte(t,n_forced*${TRANSCODE_SEGMENT_SECONDS})`,
      '-c:a', 'aac',
      '-b:a', '96k',
      '-hls_time', String(TRANSCODE_SEGMENT_SECONDS),
      '-hls_playlist_type', 'event',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', join(dir, 'seg%05d.ts'),
      playlist,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    const job: TranscodeJob = { id: randomUUID(), key, dir, playlist, startedAt: Date.now(), lastAccess: Date.now(), done: false, proc };
    proc.stderr?.on('data', (chunk: Buffer) => this.log.debug(`transcode ${key}: ${chunk.toString().trim().slice(0, 200)}`));
    proc.once('close', (code) => {
      job.done = true;
      if (code !== 0) this.log.warn(`transcode ${key} exited with code ${code}`);
    });
    proc.once('error', (err) => {
      job.done = true;
      this.log.warn(`transcode ${key} failed: ${err.message}`);
    });
    this.transcodeJobs.set(key, job);
    return job;
  }

  /** ffmpeg writes the playlist before the first segment is final; wait for
   * that file so the player gets a playable entry instead of a 404. */
  private async waitForPlaylist(job: TranscodeJob): Promise<boolean> {
    const deadline = Date.now() + TRANSCODE_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      try {
        const text = await readFile(job.playlist, 'utf8');
        if (text.includes('#EXTINF')) return true;
      } catch {
        // not written yet
      }
      if (job.done) return false;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return false;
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
      frigateId: frigateSlug(dto.name),
      sourceType: dto.sourceType ?? inferSourceType(dto.rtspUrl),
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

  @Post(':id/provision')
  @RequireCapability('cameras.manage')
  async reprovision(@SiteId() siteId: string, @Param('id') id: string) {
    // Manual reconnect: the MJPEG player retries on its own and Frigate
    // reopens dropped streams by itself, but a row whose provisioning once
    // deferred (phone offline, wrong URL) never retries — this re-runs it
    // with the stored URL and restarts Frigate on success.
    const cam = await this.cameras.reprovision(id, siteId);
    this.audit.record('camera.provision', 'camera', undefined, siteId);
    return cam;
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
    @Query('q') q: string | undefined,
    @Res() res: Response,
  ) {
    // Browser <img> tags cannot send Authorization headers, so live view
    // authenticates with a short-lived view token minted below (?t=).
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token as string, id);
    // First frame up front: failure here is a 400 (unknown/no frame) so the
    // player offers retry; afterwards the loop best-efforts until disconnect.
    // The camera/site check happens ONCE here — the loop reuses the Frigate key
    // so no per-frame DB round-trip sits between capture and pixels.
    const { key: frigateKey, sourceHeight } = await this.cameras.mjpegTarget(id, siteId);
    const preset = LIVE_QUALITY[liveQuality(q)];
    // Never ask Frigate to upscale a smaller source: that costs bandwidth and
    // adds no detail.
    const height = preset.height && (!sourceHeight || preset.height < sourceHeight) ? preset.height : undefined;
    const opts = { height, quality: preset.quality };
    const first = await this.cameras.mjpegFrame(id, siteId, opts);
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
      // Poll at the source's frame rate, not slower: Frigate refreshes
      // latest.jpg faster than the old 500ms sleep, so that sleep WAS the
      // live-view latency. Duplicate frames are dropped instead of relayed —
      // same visual latency, a fraction of the bandwidth and browser decode.
      let lastSent = first.jpeg;
      for (;;) {
        if (res.writableEnded) break;
        await pause(150);
        if (res.writableEnded) break;
        const jpeg = await this.cameras.mjpegSnapshot(frigateKey, opts);
        if (!jpeg || jpeg.equals(lastSent)) continue;
        lastSent = jpeg;
        await send(jpeg);
        res.write('\r\n');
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
    return this.cameras.recordings(id, from, to, siteId);
  }

  /** Long-lived (2h) read token for HLS/clip/audio — a playback session can
   *  easily outlive the 10-minute live-view token. Camera+site bound. */
  @Get(':id/playback-token')
  async playbackToken(@SiteId() siteId: string, @Param('id') id: string, @Req() req: Request) {
    await this.inSite(id, siteId);
    const sub = (req as unknown as { userId?: string }).userId ?? '';
    return this.cameras.mintView(id, siteId, sub, 7200);
  }

  /** HLS/MP4 proxy: the NVR generates the media, Sentinel only passes it
   *  through (and rewrites HLS playlist URIs so the view token survives). */
  @Get(':id/vod/*')
  @Public()
  async vod(
    @Param('id') id: string,
    @Param('0') path: string,
    @Query('t') token: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token, id);
    const { upstream, headers } = await this.cameras.playbackTarget(id, path, siteId);
    const query = new URLSearchParams(req.query as Record<string, string>);
    query.delete('t');
    const target = `${upstream}${query.toString() ? `?${query.toString()}` : ''}`;
    const upstreamRes = await fetch(target, {
      headers: {
        ...(headers ?? {}),
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
    }).catch(() => null);
    if (!upstreamRes) throw new ServiceUnavailableException('NVR playback is unreachable');
    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      res.status(upstreamRes.status).setHeader('Content-Type', 'application/json');
      res.send(JSON.stringify({ error: `playback unavailable (${upstreamRes.status})` }));
      return;
    }
    const contentType = upstreamRes.headers.get('content-type') ?? 'application/octet-stream';
    res.status(upstreamRes.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = upstreamRes.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (contentType.includes('mpegurl') || path.split('?')[0].endsWith('.m3u8')) {
      const origin = `${req.get('x-forwarded-proto') ?? req.protocol}://${req.get('x-forwarded-host') ?? req.get('host')}`;
      const playlistUrl = `${origin}${(req.originalUrl ?? req.path).split('?')[0]}`;
      const text = await upstreamRes.text();
      res.removeHeader('Content-Length');
      res.send(rewritePlaylist(text, playlistUrl, origin, token));
      return;
    }
    if (!upstreamRes.body) {
      res.end();
      return;
    }
    Readable.fromWeb(upstreamRes.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
  }

  /** Re-encoded HLS playback for recordings the browser cannot decode (MJPEG).
   * The first request starts ffmpeg and returns a growing event playlist;
   * hls.js/Safari poll this same URL for newly finished segments. */
  @Get(':id/transcode.m3u8')
  @Public()
  async transcodePlaylist(
    @Param('id') id: string,
    @Query('t') token: string | undefined,
    @Query('start') start: string,
    @Query('end') end: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token, id);
    const s = epochSeconds(start);
    const e = epochSeconds(end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw new BadRequestException('start/end must be a valid ascending time range');
    if (e - s > EXPORT_MAX_SECONDS) {
      throw new BadRequestException(`playback is limited to ${Math.round(EXPORT_MAX_SECONDS / 60)} minutes — pick a shorter range`);
    }
    const job = await this.ensureTranscodeJob(id, s, e, siteId);
    job.lastAccess = Date.now();
    if (!(await this.waitForPlaylist(job))) {
      this.disposeTranscodeJob(job.key, job);
      throw new ServiceUnavailableException('transcode unavailable for that range');
    }
    const text = await readFile(job.playlist, 'utf8');
    const origin = `${req.get('x-forwarded-proto') ?? req.protocol}://${req.get('x-forwarded-host') ?? req.get('host')}`;
    const dirUrl = `${origin}${(req.originalUrl ?? req.path).split('?')[0]}`.replace(/[^/]*$/, '');
    const suffix = `t=${encodeURIComponent(token)}`;
    const rewritten = text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return line;
        const file = trimmed.split('/').pop() ?? trimmed;
        return `${dirUrl}transcode/${job.id}/${encodeURIComponent(file)}?${suffix}`;
      })
      .join('\n');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(rewritten);
  }

  @Get(':id/transcode/:jobId/:file')
  @Public()
  async transcodeSegment(
    @Param('id') id: string,
    @Param('jobId') jobId: string,
    @Param('file') file: string,
    @Query('t') token: string | undefined,
    @Res() res: Response,
  ) {
    if (!token) siteForbidden();
    this.cameras.verifyView(token, id);
    if (!/^seg\d+\.ts$/.test(file)) throw new NotFoundException('invalid segment');
    const job = [...this.transcodeJobs.values()].find((candidate) => candidate.id === jobId);
    if (!job) throw new NotFoundException('transcode job not found');
    job.lastAccess = Date.now();
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(join(job.dir, file), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  /** Evidence clip: the NVR exports/proxies the range as MP4. With `encode=1`
   *  the backend re-encodes to H.264 first — raw MJPEG recordings can be
   *  ~16 Mbit/s, which made a one-hour "export window" a multi-GB download
   *  that appeared to never finish. */
  @Get(':id/clip')
  @Public()
  async clip(
    @Param('id') id: string,
    @Query('t') token: string | undefined,
    @Query('start') start: string,
    @Query('end') end: string,
    @Query('encode') encode: string | undefined,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token, id);
    const s = epochSeconds(start);
    const e = epochSeconds(end);
    const transcode = encode === '1' || encode === 'true';
    if (transcode) {
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw new BadRequestException('start/end must be a valid ascending time range');
      if (e - s > EXPORT_MAX_SECONDS) {
        throw new BadRequestException(`exports are limited to ${Math.round(EXPORT_MAX_SECONDS / 60)} minutes — pick a shorter range`);
      }
    }
    const { upstream, key, headers } = await this.cameras.clipTarget(id, start, end, siteId);
    const upstreamRes = await fetch(upstream, { headers: headers ?? {} }).catch(() => null);
    if (!upstreamRes?.ok) {
      res.status(upstreamRes?.status ?? 503).setHeader('Content-Type', 'application/json');
      res.send(JSON.stringify({ error: 'clip unavailable for that range' }));
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    // `inline` for the player (a <video> source must not be forced to
    // download); `attachment` only for the explicit export button.
    res.setHeader(
      'Content-Disposition',
      download === '1'
        ? `attachment; filename="${key}-${Math.floor(s)}-${Math.floor(e)}.mp4"`
        : 'inline',
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!upstreamRes.body) {
      res.end();
      return;
    }
    const input = Readable.fromWeb(upstreamRes.body as Parameters<typeof Readable.fromWeb>[0]);
    if (!transcode) {
      input.pipe(res);
      return;
    }
    const ffmpeg = spawn(process.env.FFMPEG_PATH ?? 'ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-map', '0:v:0',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '28',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '96k',
      // Fragmented MP4: the browser can start saving immediately and the
      // stream needs no seekable output.
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'ignore'] });
    input.pipe(ffmpeg.stdin!);
    ffmpeg.stdout!.pipe(res);
    ffmpeg.on('error', (err) => {
      this.log.warn(`clip transcode failed for ${key}: ${err.message}`);
      res.destroy(err);
    });
    res.on('close', () => {
      ffmpeg.kill('SIGKILL');
      input.destroy();
    });
  }

  /**
   * Opt-in live audio. The dashboard's live view is MJPEG snapshots (no
   * audio track), so sound needs one extra pull from the camera source and an
   * MP3 encode browsers can stream natively. Deliberately user-initiated:
   * constrained phone cameras cap concurrent consumers, so silence is better
   * than starving the detection stream when nobody asked to listen.
   */
  @Get(':id/audio')
  @Public()
  async audio(@Param('id') id: string, @Query('t') token: string | undefined, @Res() res: Response) {
    if (!token) siteForbidden();
    const siteId = this.cameras.verifyView(token, id);
    const { url } = await this.cameras.audioSource(id, siteId);
    const ffmpeg = spawn(
      process.env.FFMPEG_PATH ?? 'ffmpeg',
      ['-nostdin', '-loglevel', 'error', '-fflags', 'nobuffer', '-i', url, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let started = false;
    const fail = (reason: string) => {
      if (started) return;
      started = true;
      clearTimeout(timer);
      res.status(503).json({ error: reason });
      ffmpeg.kill('SIGKILL');
    };
    const timer = setTimeout(() => fail('camera has no audio track or did not answer'), 12000);
    ffmpeg.once('error', (err) => fail(`audio relay unavailable: ${err.message}`));
    ffmpeg.stdout.once('data', () => {
      if (started) return;
      started = true;
      clearTimeout(timer);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();
    });
    ffmpeg.stdout.on('data', (chunk: Buffer) => {
      if (started && !res.writableEnded) res.write(chunk);
    });
    ffmpeg.stderr.on('data', (chunk: Buffer) => this.log.debug(`ffmpeg audio: ${chunk.toString().trim().slice(0, 200)}`));
    ffmpeg.once('close', () => {
      clearTimeout(timer);
      if (!started) fail('camera has no audio track');
      else if (!res.writableEnded) res.end();
    });
    res.on('close', () => {
      clearTimeout(timer);
      ffmpeg.kill('SIGKILL');
    });
  }

  @Get(':id/storage-estimate') async storage(@SiteId() siteId: string, @Param('id') id: string) {
    await this.inSite(id, siteId);
    return this.cameras.storageEstimate(id);
  }

  @Post(':id/ptz')
  @RequireCapability('cameras.manage')
  async ptz(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: PtzDto) {
    const res = await this.cameras.ptz(id, dto.action as 'up' | 'down' | 'left' | 'right' | 'zoomIn' | 'zoomOut' | 'stop' | 'preset', { preset: dto.preset, speed: dto.speed }, siteId);
    this.audit.record('camera.ptz', 'camera', undefined, siteId);
    return res;
  }

  /** ONVIF media profiles + encoder settings (live/record quality choices). */
  @Get(':id/onvif/profiles')
  async onvifProfiles(@SiteId() siteId: string, @Param('id') id: string) {
    await this.inSite(id, siteId);
    return this.cameras.onvifProfiles(id, siteId);
  }

  /** Adopt an ONVIF profile's stream (the recorder records it as-is). */
  @Post(':id/onvif/profiles/:token/apply')
  @RequireCapability('cameras.manage')
  async applyOnvifProfile(@SiteId() siteId: string, @Param('id') id: string, @Param('token') token: string) {
    const cam = await this.cameras.onvifApplyProfile(id, token, siteId);
    this.audit.record('camera.onvif.profile', 'camera', id, siteId);
    return cam;
  }

  /** Legal encoder values (resolutions, fps, quality and bitrate ranges). */
  @Get(':id/onvif/encoders/:token/options')
  async onvifEncoderOptions(@SiteId() siteId: string, @Param('id') id: string, @Param('token') token: string) {
    await this.inSite(id, siteId);
    return this.cameras.onvifEncoderOptions(id, token, siteId);
  }

  /** Change the camera's own encoder (quality / fps / bitrate / resolution). */
  @Put(':id/onvif/encoders/:token')
  @RequireCapability('cameras.manage')
  async setOnvifEncoder(@SiteId() siteId: string, @Param('id') id: string, @Param('token') token: string, @Body() dto: EncoderDto) {
    const res = await this.cameras.onvifSetEncoder(id, token, dto, siteId);
    this.audit.record('camera.onvif.encoder', 'camera', id, siteId);
    return res;
  }
}

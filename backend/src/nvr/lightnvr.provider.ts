import { BadRequestException, Logger } from '@nestjs/common';
import type { NvrProvider, NvrSegment, NvrTarget, ProvisionCamera, ProvisionResult } from './nvr.types';
import { normalizeStreamUrl, validStreamUrl } from './stream-utils';

interface LightNvrStream {
  name?: string;
  url?: string;
  status?: string;
  streaming_enabled?: boolean;
  width?: number;
  height?: number;
  fps?: number;
  retention_days?: number;
}

interface LightNvrRecording {
  id?: number | string;
  stream?: string;
  start_time?: string;
  end_time?: string | null;
  start_time_unix?: number;
  end_time_unix?: number | null;
  duration?: number;
}

const KEY_RE = /^[a-z0-9_]{1,100}$/;

/**
 * LightNVR driver (opensensor/lightNVR). Unlike Frigate it has a real camera
 * CRUD API, so provisioning is a few idempotent REST calls and needs no file
 * rewrite or container restart.
 */
export class LightNvrProvider implements NvrProvider {
  readonly id = 'lightnvr' as const;
  private readonly log = new Logger(LightNvrProvider.name);
  /** recording id → owning stream. Range requests hit this on every seek, so
   *  a short cache avoids an extra API round-trip per media request. */
  private readonly ownerCache = new Map<string, { stream?: string; at: number }>();

  private base(): string {
    return (process.env.LIGHTNVR_URL ?? 'http://lightnvr:8080').replace(/\/+$/, '');
  }

  private authHeaders(): Record<string, string> {
    const apiKey = process.env.LIGHTNVR_API_KEY ?? '';
    if (apiKey) return { 'X-API-Key': apiKey };
    const user = process.env.LIGHTNVR_USERNAME ?? 'admin';
    const pass = process.env.LIGHTNVR_PASSWORD ?? '';
    if (!pass) return {};
    return { Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` };
  }

  private async request(path: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const headers: Record<string, string> = { ...this.authHeaders(), ...((init.headers as Record<string, string>) ?? {}) };
    if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    try {
      return await fetch(`${this.base()}${path}`, { ...init, headers, signal: ctl.signal });
    } finally {
      clearTimeout(t);
    }
  }

  private async streams(): Promise<LightNvrStream[]> {
    const res = await this.request('/api/streams');
    if (!res.ok) throw new Error(`lightnvr ${res.status}`);
    const body = (await res.json()) as { streams?: LightNvrStream[] } | LightNvrStream[];
    return Array.isArray(body) ? body : (body.streams ?? []);
  }

  async cameraKeys(): Promise<string[] | null> {
    try {
      return (await this.streams()).map((s) => s.name ?? '').filter(Boolean);
    } catch {
      return null;
    }
  }

  async snapshot(key: string, _opts: import('./nvr.types').SnapshotOptions = {}): Promise<Buffer> {
    // LightNVR's authenticated go2rtc proxy: no host port is published and
    // snapshots never leave the internal network without a credential.
    // (Quality options are Frigate-only; go2rtc returns the native frame.)
    const res = await this.request(`/go2rtc/api/frame.jpeg?src=${encodeURIComponent(key)}`, {}, 8000);
    if (!res.ok) throw new Error(`lightnvr frame ${res.status}`);
    const jpeg = Buffer.from(await res.arrayBuffer());
    if (jpeg.length === 0) throw new Error('empty frame');
    return jpeg;
  }

  async recordings(key: string, after: number, before: number): Promise<NvrSegment[]> {
    const start = new Date(after * 1000).toISOString();
    const end = new Date(before * 1000).toISOString();
    // The list endpoint caps a page at 1000 rows; short segment durations
    // (LightNVR defaults to 30s) overflow that on a day-long window, so keep
    // paging. The cap only protects the backend from a pathological range.
    const rows: LightNvrRecording[] = [];
    for (let page = 1; page <= 20; page++) {
      const qs = new URLSearchParams({ stream: key, start, end, page: String(page), limit: '1000' });
      const res = await this.request(`/api/recordings?${qs.toString()}`, {}, 12_000);
      if (!res.ok) throw new Error(`lightnvr ${res.status}`);
      const body = (await res.json()) as { recordings?: LightNvrRecording[] } | LightNvrRecording[];
      const batch = Array.isArray(body) ? body : (body.recordings ?? []);
      rows.push(...batch);
      if (batch.length < 1000) break;
    }
    return rows
      .filter((r) => r.start_time && (r.end_time || r.start_time_unix))
      .map((r) => {
        const startIso = r.start_time as string;
        const startSec = r.start_time_unix ?? Math.floor(new Date(startIso).getTime() / 1000);
        const endSec = r.end_time_unix ?? (r.end_time ? Math.floor(new Date(r.end_time).getTime() / 1000) : Math.floor(Date.now() / 1000));
        return {
          start: startIso,
          end: r.end_time ?? new Date(endSec * 1000).toISOString(),
          duration: Math.max(0, r.duration ?? endSec - startSec),
          ...(r.id !== undefined ? { recordingId: String(r.id) } : {}),
        };
      });
  }

  async playbackTarget(key: string, path: string): Promise<NvrTarget> {
    const match = path.match(/^recording\/(\d+)$/);
    if (!match) throw new BadRequestException('lightnvr playback path must be recording/<id>');
    // The view token is camera-bound, so verify the recording belongs to this
    // stream before proxying it. The lookup is best-effort: if LightNVR cannot
    // answer, playback still goes ahead and the play endpoint decides.
    const id = match[1];
    const cached = this.ownerCache.get(id);
    let rec: LightNvrRecording | null = null;
    if (cached && Date.now() - cached.at < 300_000) {
      rec = { stream: cached.stream };
    } else {
      rec = await this.recording(id).catch(() => null);
      if (rec) {
        if (this.ownerCache.size > 1000) this.ownerCache.clear();
        this.ownerCache.set(id, { stream: rec.stream, at: Date.now() });
      }
    }
    if (rec?.stream && rec.stream !== key) throw new BadRequestException('playback path does not match camera');
    return {
      upstream: `${this.base()}/api/recordings/play/${id}`,
      key,
      headers: this.authHeaders(),
    };
  }

  private async recording(id: string): Promise<LightNvrRecording | null> {
    const res = await this.request(`/api/recordings/${encodeURIComponent(id)}`, {}, 8000);
    if (!res.ok) return null;
    const body = (await res.json()) as LightNvrRecording | { recording?: LightNvrRecording };
    return 'recording' in body && body.recording ? body.recording : (body as LightNvrRecording);
  }

  async clipTarget(key: string, start: number, end: number): Promise<NvrTarget> {
    // LightNVR exports a whole segment rather than an arbitrary range. Pick
    // the recording covering the request (or the first one in the window) and
    // stream that MP4 as evidence.
    const segments = await this.recordings(key, start, end).catch(() => []);
    const hit = segments.find((s) => {
      const s0 = Math.floor(new Date(s.start).getTime() / 1000);
      const s1 = Math.floor(new Date(s.end).getTime() / 1000);
      return s0 < end && s1 > start;
    }) ?? segments[0];
    if (!hit?.recordingId) throw new BadRequestException('no recording covers that range');
    return {
      upstream: `${this.base()}/api/recordings/play/${encodeURIComponent(hit.recordingId)}`,
      key,
      headers: this.authHeaders(),
    };
  }

  async fetchMedia(pathOrUrl: string): Promise<Buffer> {
    // Event snapshots are relative (`/api/snapshots/...`). Pin absolute URLs
    // to the recorder origin so a payload cannot redirect the Basic-auth
    // credential to another host.
    const base = new URL(`${this.base()}/`);
    let url: URL;
    try {
      url = new URL(pathOrUrl, base);
    } catch {
      throw new Error('invalid lightnvr media path');
    }
    if (url.origin !== base.origin) throw new Error('lightnvr media path must stay on the recorder');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await fetch(url, { headers: this.authHeaders(), signal: ctl.signal });
      if (!res.ok) throw new Error(`lightnvr media ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } finally {
      clearTimeout(t);
    }
  }

  async provision(cam: ProvisionCamera): Promise<ProvisionResult> {
    if (!KEY_RE.test(cam.key)) {
      return { ok: false, reason: `unsupported camera key "${cam.key}" (a-z, 0-9, _)` };
    }
    if (!validStreamUrl(cam.streamUrl)) {
      return { ok: false, reason: 'stream URL must be http(s) or rtsp without spaces/quotes' };
    }
    let existing: LightNvrStream[] = [];
    try {
      existing = await this.streams();
    } catch (err) {
      return { ok: false, reason: `lightnvr unreachable: ${(err as Error).message}` };
    }
    const want = normalizeStreamUrl(cam.streamUrl);
    const dupe = existing.find((s) => s.name !== cam.key && want && s.url && normalizeStreamUrl(s.url) === want);
    if (dupe) {
      return { ok: false, reason: `that exact stream is already used by "${dupe.name}" — a second consumer gets no frames (source-side limit).` };
    }
    const body: Record<string, unknown> = {
      name: cam.key,
      url: cam.streamUrl,
      enabled: true,
      streaming_enabled: true,
      record: true,
      segment_duration: 900,
      ...(cam.width ? { width: cam.width } : {}),
      ...(cam.height ? { height: cam.height } : {}),
      ...(cam.fps ? { fps: cam.fps } : {}),
      ...(cam.retentionDays ? { retention_days: cam.retentionDays } : {}),
    };
    const isUpdate = existing.some((s) => s.name === cam.key);
    let res: Response;
    try {
      res = await this.request(
        isUpdate ? `/api/streams/${encodeURIComponent(cam.key)}` : '/api/streams',
        { method: isUpdate ? 'PUT' : 'POST', body: JSON.stringify(body) },
        20_000,
      );
    } catch (err) {
      return { ok: false, reason: `lightnvr provisioning failed: ${(err as Error).message}` };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, reason: `lightnvr rejected the camera (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}` };
    }
    const live = await this.waitForConnection(cam.key);
    if (live) {
      return { ok: true, reason: `provisioned in LightNVR${isUpdate ? '' : ' — picture is live'}` };
    }
    // Roll back only a brand-new stream; never delete an existing camera the
    // operator was merely re-pointing at a new URL.
    if (!isUpdate) await this.deprovision(cam.key).catch(() => undefined);
    return { ok: false, reason: 'no frames from the stream within the timeout — camera left out of LightNVR' };
  }

  private async waitForConnection(key: string, timeoutMs = 90_000): Promise<boolean> {
    const started = Date.now();
    for (;;) {
      try {
        const res = await this.request(`/api/streams/${encodeURIComponent(key)}`, {}, 8000);
        if (res.ok) {
          const body = (await res.json()) as LightNvrStream | { stream?: LightNvrStream };
          const stream = 'stream' in body && body.stream ? body.stream : (body as LightNvrStream);
          if (stream.status === 'connected') return true;
        }
      } catch (err) {
        this.log.debug(`lightnvr status poll: ${(err as Error).message}`);
      }
      if (Date.now() - started > timeoutMs) return false;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  async deprovision(key: string): Promise<void> {
    if (!KEY_RE.test(key)) return;
    const res = await this.request(`/api/streams/${encodeURIComponent(key)}`, { method: 'DELETE' }, 15_000);
    if (!res.ok && res.status !== 404) {
      this.log.warn(`lightnvr deprovision ${key}: HTTP ${res.status}`);
    }
  }
}

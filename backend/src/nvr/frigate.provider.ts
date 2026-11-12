import { BadRequestException } from '@nestjs/common';
import type { NvrProvider, NvrSegment, NvrTarget, SnapshotOptions } from './nvr.types';

/**
 * Frigate driver. Read paths are thin HTTP calls; camera *provisioning* stays
 * in CamerasService because it owns the marked section of config/frigate.yml
 * and Frigate's restart contract (see 08-deployment.md §2).
 */
export class FrigateProvider implements NvrProvider {
  readonly id = 'frigate' as const;

  private base(): string {
    return process.env.FRIGATE_URL ?? 'http://frigate:5000';
  }

  private async request(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await fetch(`${this.base()}${path}`, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(t);
    }
  }

  async cameraKeys(): Promise<string[] | null> {
    try {
      const res = await this.request('/api/stats');
      if (!res.ok) return null;
      const body = (await res.json()) as { cameras?: Record<string, unknown> };
      return body.cameras ? Object.keys(body.cameras) : null;
    } catch {
      return null;
    }
  }

  async snapshot(key: string, opts: SnapshotOptions = {}): Promise<Buffer> {
    // Frigate renders latest.jpg on demand and honours `height` (resize) and
    // `quality` (JPEG 1-100), so live-view quality costs no extra camera pull.
    const query = new URLSearchParams();
    if (opts.height && opts.height > 0) query.set('height', String(Math.round(opts.height)));
    if (opts.quality && opts.quality > 0) query.set('quality', String(Math.min(100, Math.round(opts.quality))));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    const snap = await this.request(`/api/${encodeURIComponent(key)}/latest.jpg${suffix}`);
    if (!snap.ok) throw new Error(`frigate ${snap.status}`);
    const jpeg = Buffer.from(await snap.arrayBuffer());
    if (jpeg.length === 0) throw new Error('empty frame');
    return jpeg;
  }

  async recordings(key: string, after: number, before: number): Promise<NvrSegment[]> {
    const res = await this.request(
      `/api/${encodeURIComponent(key)}/recordings?after=${after}&before=${before}`,
      {},
      10_000,
    );
    if (!res.ok) throw new Error(`frigate ${res.status}`);
    const rows = (await res.json()) as Array<{ start_time?: number; end_time?: number; duration?: number }>;
    return (Array.isArray(rows) ? rows : [])
      .filter((r) => typeof r.start_time === 'number' && typeof r.end_time === 'number')
      .map((r) => ({
        start: new Date(r.start_time! * 1000).toISOString(),
        end: new Date(r.end_time! * 1000).toISOString(),
        duration: Math.max(0, Math.round((r.duration ?? r.end_time! - r.start_time!) * 10) / 10),
      }));
  }

  async playbackTarget(key: string, path: string): Promise<NvrTarget> {
    const first = path.split('/')[0];
    if (!first || first !== key) throw new BadRequestException('playback path does not match camera');
    return { upstream: `${this.base()}/vod/${path}`, key };
  }

  async clipTarget(key: string, start: number, end: number): Promise<NvrTarget> {
    return { upstream: `${this.base()}/api/${encodeURIComponent(key)}/start/${start}/end/${end}/clip.mp4`, key };
  }

  async fetchMedia(pathOrUrl: string): Promise<Buffer> {
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${this.base()}${pathOrUrl}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`frigate media ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

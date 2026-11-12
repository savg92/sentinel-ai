'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, Download, FileVideo, Loader2, Maximize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from 'lucide-react';
import { apiJson } from '../lib/api-client';
import { useLocale } from './LocaleProvider';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

export interface RecordingSegment {
  start: string;
  end: string;
  duration: number;
  /** LightNVR plays whole recording rows; Frigate plays HLS ranges. */
  recordingId?: string;
}

interface RecordingsResponse {
  provider?: 'frigate' | 'lightnvr';
  segments: RecordingSegment[];
}

const RANGES = ['15m', '1h', '6h', '24h', 'day'] as const;
type RangeKey = (typeof RANGES)[number];
const RANGE_KEYS = {
  '15m': 'playback.range.15m',
  '1h': 'playback.range.1h',
  '6h': 'playback.range.6h',
  '24h': 'playback.range.24h',
  day: 'playback.range.day',
} as const;

function today(): string {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function dayBounds(date: string): { start: number; end: number } {
  const start = new Date(`${date}T00:00:00`).getTime() / 1000;
  return { start, end: start + 24 * 3600 };
}

/** Time window for a preset. Past days give that day's tail; today ends now. */
function windowFor(date: string, range: RangeKey): { from: number; to: number } {
  const { start, end } = dayBounds(date);
  const now = Date.now() / 1000;
  const to = Math.min(now, end);
  if (range === 'day') return { from: start, to };
  const hours = { '15m': 0.25, '1h': 1, '6h': 6, '24h': 24 }[range];
  return { from: Math.max(start, to - hours * 3600), to };
}

function timeLabel(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Frigate writes fixed ~10s files; a gap larger than this means recording
 * actually stopped (motion-off window, restart), not a new file boundary. */
const RUN_GAP_SECONDS = 45;

/** Must match the backend ceiling (EXPORT_MAX_SECONDS in cameras.controller). */
const EXPORT_MAX_MINUTES = 15;
const EXPORT_MINUTE_CHOICES = ['1', '2', '5', '10', '15'] as const;

interface RecordingRun {
  start: string;
  end: string;
  seconds: number;
  count: number;
  recordingId?: string;
}

/** Merge adjacent segments into the continuous stretches an operator wants
 * to watch, so the UI never asks them to click 202 ten-second files. */
function groupRuns(segments: RecordingSegment[]): RecordingRun[] {
  const runs: RecordingRun[] = [];
  const sorted = [...segments].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  for (const seg of sorted) {
    const start = new Date(seg.start).getTime();
    const end = new Date(seg.end).getTime();
    const last = runs[runs.length - 1];
    const lastEnd = last ? new Date(last.end).getTime() : 0;
    if (last && (seg.recordingId ?? '') === (last.recordingId ?? '') && start - lastEnd <= RUN_GAP_SECONDS * 1000) {
      if (end > lastEnd) last.end = seg.end;
      last.seconds += Math.max(0, (end - start) / 1000);
      last.count += 1;
    } else {
      runs.push({ start: seg.start, end: seg.end, seconds: Math.max(0, (end - start) / 1000), count: 1, recordingId: seg.recordingId });
    }
  }
  return runs;
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

/**
 * Recordings browser: pick a day + window, see the segments that actually
 * exist, then play a segment/range through the backend. Frigate uses its HLS
 * proxy; LightNVR serves whole MP4 recordings, so each row carries a
 * `recordingId` and the player streams that file natively.
 * Playback uses the browser's own <video> controls (play/pause, seek, volume,
 * speed, PiP, fullscreen) plus explicit controls for the ones operators reach
 * for during review, and a one-click MP4 export for evidence.
 */
export function PlaybackPlayer({ cameraId, frigateKey }: { cameraId: string; frigateKey: string }) {
  const { tr, locale } = useLocale();
  const [date, setDate] = useState(today);
  const [range, setRange] = useState<RangeKey>('1h');
  const [segments, setSegments] = useState<RecordingSegment[]>([]);
  const [provider, setProvider] = useState<'frigate' | 'lightnvr'>('frigate');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [src, setSrc] = useState('');
  const [rangeLabel, setRangeLabel] = useState('');
  const [playStart, setPlayStart] = useState<number>(0);
  const [starting, setStarting] = useState(false);
  const [token, setToken] = useState('');
  const [tokenExpires, setTokenExpires] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState('1');
  const [playing, setPlaying] = useState(false);
  const [exportMinutes, setExportMinutes] = useState('5');
  const [exportNote, setExportNote] = useState('');
  const [fallbackNote, setFallbackNote] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);

  const windowNow = useMemo(() => windowFor(date, range), [date, range]);
  const runs = useMemo(() => groupRuns(segments), [segments]);
  const totalSeconds = useMemo(() => runs.reduce((sum, r) => sum + r.seconds, 0), [runs]);

  async function getToken(force = false): Promise<string> {
    if (!force && token && Date.now() < tokenExpires) return token;
    const d = await apiJson<{ token?: string; expiresIn?: number }>(`/cameras/${cameraId}/playback-token`);
    if (!d?.token) throw new Error('no playback token');
    setToken(d.token);
    setTokenExpires(Date.now() + Math.max(60, (d.expiresIn ?? 7200) - 60) * 1000);
    return d.token;
  }

  async function loadSegments() {
    setLoading(true);
    setError('');
    try {
      const d = await apiJson<RecordingsResponse>(
        `/cameras/${cameraId}/recordings?from=${encodeURIComponent(new Date(windowNow.from * 1000).toISOString())}&to=${encodeURIComponent(new Date(windowNow.to * 1000).toISOString())}`,
      );
      setProvider(d?.provider ?? 'frigate');
      setSegments(d?.segments ?? []);
    } catch (err) {
      setSegments([]);
      setError(err instanceof Error ? err.message : tr('playback.loadFailed'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Segments are the ground truth for what can be played; reload on window change.
    void loadSegments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraId, windowNow.from, windowNow.to]);

  /** Frigate's VOD/HLS module only remuxes codecs browsers can play. Cameras
   * recorded as MJPEG (cheap phone streams) answer 400 here, which used to
   * look like "this camera has no recordings". Probe the manifest first and
   * fall back to the re-encoded MP4 clip so the footage stays watchable. */
  async function hlsPlayable(url: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      await res.body?.cancel();
      return true;
    } catch {
      return false;
    }
  }

  async function play(startIso: string, endIso: string, label: string, recordingId?: string) {
    setStarting(true);
    setPlaybackError(false);
    setError('');
    setFallbackNote('');
    try {
      const t = await getToken(true);
      const s = Math.floor(new Date(startIso).getTime() / 1000);
      const e = Math.ceil(new Date(endIso).getTime() / 1000);
      if (provider === 'lightnvr' && recordingId) {
        // LightNVR streams a whole recording row as MP4 with byte ranges.
        setSrc(`${API_BASE}/cameras/${cameraId}/vod/recording/${encodeURIComponent(recordingId)}?t=${encodeURIComponent(t)}`);
      } else {
        const hlsUrl = `${API_BASE}/cameras/${cameraId}/vod/${encodeURIComponent(frigateKey)}/start/${s}/end/${e}/master.m3u8?t=${encodeURIComponent(t)}`;
        if (await hlsPlayable(hlsUrl)) {
          setSrc(hlsUrl);
        } else {
          // Browser-incompatible recording codec (MJPEG): the backend
          // re-encodes the range into a growing HLS playlist. HLS sidesteps
          // Safari's dislike of chunked fragmented MP4 and starts playing as
          // soon as the first segment is written. Both fallbacks share the
          // export ceiling, so clamp long runs instead of failing outright.
          const cappedEnd = Math.min(e, s + EXPORT_MAX_MINUTES * 60);
          const transcodeUrl = `${API_BASE}/cameras/${cameraId}/transcode.m3u8?start=${s}&end=${cappedEnd}&t=${encodeURIComponent(t)}`;
          if (await hlsPlayable(transcodeUrl)) {
            setSrc(transcodeUrl);
          } else {
            setSrc(`${API_BASE}/cameras/${cameraId}/clip?start=${s}&end=${cappedEnd}&encode=1&t=${encodeURIComponent(t)}`);
          }
          setFallbackNote(tr('playback.transcodeFallback', { n: EXPORT_MAX_MINUTES }));
        }
      }
      setPlayStart(s);
      setRangeLabel(label);
    } catch {
      setError(tr('playback.unavailable'));
    } finally {
      setStarting(false);
    }
  }

  /** Export is re-encoded server-side (`encode=1`): raw MJPEG recordings run
   * at ~16 Mbit/s, so a "quick" window used to be a multi-GB download that
   * never seemed to finish. H.264 CRF 28 makes the same range small enough to
   * download, and the 15-minute cap bounds both time and file size. */
  async function download(startIso: string, endIso: string) {
    setError('');
    setExportNote('');
    try {
      const t = await getToken();
      const s = Math.floor(new Date(startIso).getTime() / 1000);
      const e = Math.ceil(new Date(endIso).getTime() / 1000);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) {
        setError(tr('playback.exportEmpty'));
        return;
      }
      if (e - s > EXPORT_MAX_MINUTES * 60) {
        setError(tr('playback.exportTooLong', { n: EXPORT_MAX_MINUTES }));
        return;
      }
      const url = `${API_BASE}/cameras/${cameraId}/clip?start=${s}&end=${e}&encode=1&download=1&t=${encodeURIComponent(t)}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `${frigateKey}-${s}-${e}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setExportNote(tr('playback.exportStarted', { duration: formatDuration(e - s) }));
    } catch {
      setError(tr('playback.unavailable'));
    }
  }

  /** Export the last N minutes of recorded footage in the selected window.
   * Anchoring to the newest segment (not the window's wall-clock end) keeps
   * the export inside real coverage when a camera is currently offline. */
  async function exportWindow() {
    const minutes = Math.min(EXPORT_MAX_MINUTES, Math.max(1, Number(exportMinutes) || 5));
    const newest = runs.reduce((max, run) => Math.max(max, new Date(run.end).getTime() / 1000), 0);
    const end = Math.min(windowNow.to, newest || windowNow.to);
    const start = Math.max(windowNow.from, end - minutes * 60);
    await download(new Date(start * 1000).toISOString(), new Date(end * 1000).toISOString());
  }

  async function playWindow() {
    if (provider === 'lightnvr') {
      // LightNVR has no range endpoint: play the first recording in the window.
      const seg = segments.find((s) => s.recordingId);
      if (seg) {
        await play(seg.start, seg.end, `${timeLabel(seg.start, locale)} – ${timeLabel(seg.end, locale)}`, seg.recordingId);
        return;
      }
    }
    await play(new Date(windowNow.from * 1000).toISOString(), new Date(windowNow.to * 1000).toISOString(), tr('playback.fullWindow'));
  }

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;
    const isHls = src.includes('.m3u8');
    if (!isHls) {
      video.src = src;
      return () => {
        video.removeAttribute('src');
        video.load();
      };
    }
    let hls: { destroy: () => void } | null = null;
    let cancelled = false;
    // Chromium reports "maybe" for Apple's MIME type without actually
    // implementing HLS, so native support is only the last resort. Prefer
    // hls.js whenever it can run (MSE); fall back to native Safari/iOS.
    const nativeHls = !!video.canPlayType('application/vnd.apple.mpegurl');
    void import('hls.js').then((mod) => {
      if (cancelled) return;
      const Hls = mod.default;
      if (!Hls.isSupported()) {
        if (nativeHls) {
          video.src = src;
          return;
        }
        setPlaybackError(true);
        return;
      }
      const inst = new Hls({ enableWorker: true });
      hls = inst;
      inst.loadSource(src);
      inst.attachMedia(video);
      inst.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        // hls.js can fail where the browser's own HLS stack succeeds (and
        // vice versa); try native once before declaring the range dead.
        if (nativeHls) {
          hls?.destroy();
          hls = null;
          video.src = src;
          return;
        }
        setPlaybackError(true);
      });
    });
    return () => {
      cancelled = true;
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [src]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="pb-date">{tr('playback.date')}</Label>
          <Input id="pb-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value || today())} className="w-40" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pb-range">{tr('playback.window')}</Label>
          <select
            id="pb-range"
            value={range}
            onChange={(e) => setRange(e.target.value as RangeKey)}
            className="flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {tr(RANGE_KEYS[r])}
              </option>
            ))}
          </select>
        </div>
        <Button type="button" variant="secondary" onClick={() => void loadSegments()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />} {tr('playback.load')}
        </Button>
        <Button type="button" onClick={() => void playWindow()} disabled={starting || loading || segments.length === 0}>
          <Play className="h-4 w-4" /> {tr('playback.playWindow')}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{tr('playback.exportLength')}</span>
        <select
          aria-label={tr('playback.exportLength')}
          title={tr('playback.exportLength')}
          value={exportMinutes}
          onChange={(e) => setExportMinutes(e.target.value)}
          className="h-9 rounded-md border border-border bg-transparent px-2 text-sm"
        >
          {EXPORT_MINUTE_CHOICES.map((m) => (
            <option key={m} value={m}>
              {tr('playback.exportLast', { n: m })}
            </option>
          ))}
        </select>
        <Button type="button" variant="secondary" size="sm" onClick={() => void exportWindow()} disabled={segments.length === 0}>
          <FileVideo className="h-4 w-4" /> {tr('playback.exportWindow')}
        </Button>
        <span className="text-xs text-muted-foreground">{tr('playback.exportNote', { n: EXPORT_MAX_MINUTES })}</span>
      </div>
      {exportNote && <p className="text-xs text-muted-foreground">{exportNote}</p>}

      {error && <p className="text-sm text-muted-foreground">{error}</p>}

      {!loading && segments.length === 0 && !error && <p className="text-sm text-muted-foreground">{tr('playback.none')}</p>}
      {segments.length > 0 && (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {tr('playback.runs', { n: runs.length })} · {formatDuration(totalSeconds)} · {timeLabel(new Date(windowNow.from * 1000).toISOString(), locale)} – {timeLabel(new Date(windowNow.to * 1000).toISOString(), locale)}
              </p>
              <p className="text-xs text-muted-foreground">{tr('playback.segmentNote')}</p>
            </div>
            {/* Coverage bar: one block per continuous stretch; click to play it. */}
            <div className="relative h-4 overflow-hidden rounded bg-muted" role="group" aria-label={tr('playback.coverage')}>
              {runs.map((run) => {
                const start = new Date(run.start).getTime() / 1000;
                const end = new Date(run.end).getTime() / 1000;
                const span = Math.max(1, windowNow.to - windowNow.from);
                const left = Math.max(0, Math.min(100, ((start - windowNow.from) / span) * 100));
                const width = Math.max(0.4, Math.min(100 - left, ((end - start) / span) * 100));
                return (
                  <button
                    key={`bar-${run.start}-${run.end}`}
                    type="button"
                    onClick={() => void play(run.start, run.end, `${timeLabel(run.start, locale)} – ${timeLabel(run.end, locale)}`, run.recordingId)}
                    className="absolute inset-y-0 bg-primary/70 hover:bg-primary"
                    style={{ left: `${left}%`, width: `${width}%` }}
                    title={`${timeLabel(run.start, locale)} – ${timeLabel(run.end, locale)}`}
                    aria-label={`${tr('playback.play')} ${timeLabel(run.start, locale)} – ${timeLabel(run.end, locale)}`}
                  />
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            {runs.map((run) => (
              <div key={`${run.start}-${run.end}-${run.recordingId ?? ''}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                <div>
                  <p className="text-sm font-medium tabular-nums">
                    {timeLabel(run.start, locale)} – {timeLabel(run.end, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tr('playback.runDetail', { duration: formatDuration(run.seconds), n: run.count })}
                  </p>
                </div>
                <Button type="button" size="sm" onClick={() => void play(run.start, run.end, `${timeLabel(run.start, locale)} – ${timeLabel(run.end, locale)}`, run.recordingId)}>
                  <Play className="h-4 w-4" /> {tr('playback.play')}
                </Button>
              </div>
            ))}
          </div>

          <details className="rounded-lg border border-border p-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">{tr('playback.showSegments', { n: segments.length })}</summary>
            <div className="mt-2 flex max-h-40 flex-wrap gap-1 overflow-y-auto">
              {segments.map((s) => (
                <button
                  key={`${s.start}-${s.end}-${s.recordingId ?? ''}`}
                  type="button"
                  onClick={() => void play(s.start, s.end, `${timeLabel(s.start, locale)} – ${timeLabel(s.end, locale)}`, s.recordingId)}
                  className="rounded border border-border px-2 py-1 text-[11px] tabular-nums hover:bg-accent"
                  title={`${formatFull(s.start)} – ${formatFull(s.end)}`}
                >
                  {timeLabel(s.start, locale)} · {Math.round(s.duration)}s
                </button>
              ))}
            </div>
          </details>
        </div>
      )}

      {src && (
        <div className="space-y-2">
          {rangeLabel && <p className="text-xs text-muted-foreground">{rangeLabel}</p>}
          {fallbackNote && <p className="text-xs text-muted-foreground">{fallbackNote}</p>}
          <video
            ref={videoRef}
            controls
            autoPlay
            playsInline
            muted={muted}
            className="w-full rounded-lg border border-border bg-black"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setPlaybackError(true)}
            onLoadedMetadata={(e) => {
              e.currentTarget.playbackRate = Number(rate);
            }}
          />
          {playbackError && <p className="text-xs text-muted-foreground">{tr('playback.unavailable')}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => videoRef.current?.play().catch(() => undefined)} disabled={playing}>
              <Play className="h-4 w-4" /> {tr('playback.play')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => videoRef.current?.pause()} disabled={!playing}>
              <Pause className="h-4 w-4" /> {tr('playback.pause')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                v.muted = !v.muted;
                setMuted(v.muted);
              }}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />} {tr('playback.audio')}
            </Button>
            <select
              aria-label={tr('playback.speed')}
              value={rate}
              onChange={(e) => {
                setRate(e.target.value);
                if (videoRef.current) videoRef.current.playbackRate = Number(e.target.value);
              }}
              className="h-9 rounded-md border border-border bg-transparent px-2 text-sm"
            >
              {['0.5', '1', '1.5', '2'].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
            <Button type="button" variant="outline" size="sm" onClick={() => void videoRef.current?.requestPictureInPicture?.().catch(() => undefined)}>
              <PictureInPicture2 className="h-4 w-4" /> {tr('playback.pip')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void videoRef.current?.requestFullscreen?.().catch(() => undefined)}>
              <Maximize className="h-4 w-4" /> {tr('playback.fullscreen')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                const from = playStart || windowNow.from;
                const s = Math.floor((from + v.currentTime) * 1000);
                void download(new Date(s).toISOString(), new Date(s + 60_000).toISOString());
              }}
            >
              <Download className="h-4 w-4" /> {tr('playback.downloadHere')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{tr('playback.audioNote')}</p>
        </div>
      )}
    </div>
  );
}

function formatFull(iso: string): string {
  return new Date(iso).toLocaleString();
}

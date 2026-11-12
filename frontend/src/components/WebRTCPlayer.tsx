'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Circle, Download, RotateCcw, Square, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { apiJson } from '../lib/api-client';
import { useMjpegToken } from '../lib/queries/stream';
import { useLocale } from './LocaleProvider';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.5;

interface Clip {
  url: string;
  name: string;
}

// Live view through GET /cameras/:id/mjpeg. Browser <img> tags cannot send
// Authorization headers (and cross-origin cookies are SameSite-blocked), so
// the stream authenticates with a short-lived view token minted over the
// authenticated API and appended as ?t= (HMAC, 10min, camera+site bound).
//
// The picture is MJPEG (Frigate snapshots), so the controls live on top of it:
// digital zoom/pan (no PTZ hardware needed), opt-in camera audio (the backend
// relays one ffmpeg pull), and a local recorder that captures exactly what is
// on screen into a downloadable clip. Everything that needs the source to
// cooperate degrades to "unavailable" instead of breaking the live view.
export function WebRTCPlayer({ cameraId, onAliveChange }: { cameraId: string; onAliveChange?: (alive: boolean) => void }) {
  type LiveQuality = 'low' | 'medium' | 'high';
  const [dead, setDead] = useState(false);
  const [quality, setQuality] = useState<LiveQuality>('high');
  const [reminted, setReminted] = useState(false);
  const { tr } = useLocale();
  const qc = useQueryClient();
  const { data } = useMjpegToken(cameraId);
  const src = data?.token ? `${API_BASE}/cameras/${cameraId}/mjpeg?t=${encodeURIComponent(data.token)}&q=${quality}` : '';

  // Remember the operator's choice per camera: a phone tile and a 1080p
  // camera have different bandwidth tradeoffs.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`sentinel.liveQuality.${cameraId}`);
      if (saved === 'low' || saved === 'medium' || saved === 'high') setQuality(saved);
    } catch {
      /* storage blocked — keep the default */
    }
  }, [cameraId]);

  function chooseQuality(next: LiveQuality) {
    setQuality(next);
    setFrameReady(false);
    try {
      localStorage.setItem(`sentinel.liveQuality.${cameraId}`, next);
    } catch {
      /* storage blocked — the in-memory choice still applies */
    }
  }

  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingRef = useRef(false);
  const rafRef = useRef(0);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const [audioOn, setAudioOn] = useState(false);
  const [audioSrc, setAudioSrc] = useState('');
  const [audioError, setAudioError] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [recordError, setRecordError] = useState(false);
  // No frame yet (offline camera / first byte still in flight) → recording has
  // nothing to draw, so the control stays disabled instead of promising a clip.
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    setDead(false);
    setReminted(false);
    setScale(1);
    setFrameReady(false);
    setOffset({ x: 0, y: 0 });
    setAudioOn(false);
    setAudioSrc('');
    setAudioError(false);
    setClip((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [cameraId]);

  useEffect(() => {
    if (cameraId && !data?.token) {
      // Token query failed — query is retry:1 then settles; mark dead so the
      // retry affordance shows instead of a blank box.
      const t = setTimeout(() => setDead((d) => (data?.token ? d : true)), 3000);
      return () => clearTimeout(t);
    }
    if (data?.token) setDead(false);
  }, [data?.token, cameraId]);

  // View tokens expire (10min): a breaking image re-mints once before
  // giving up, so long-open pages heal instead of going dead.
  async function onImgError() {
    if (reminted) {
      setDead(true);
      return;
    }
    setReminted(true);
    try {
      await qc.invalidateQueries({ queryKey: ['cameras', cameraId, 'mjpeg-token'] });
      const d = await apiJson<{ token?: string }>(`/cameras/${cameraId}/mjpeg-token`);
      if (!d?.token) setDead(true);
    } catch {
      setDead(true);
    }
  }

  // Report liveness upward: overlays (name/area/clock) must not claim a live
  // picture while the stream is dead or still waiting for its first frame.
  useEffect(() => {
    onAliveChange?.(!!src && !dead && frameReady);
  }, [src, dead, frameReady, onAliveChange]);

  const clampOffset = useCallback((next: { x: number; y: number }, atScale: number) => {
    const el = frameRef.current;
    if (!el) return next;
    const maxX = ((atScale - 1) * el.clientWidth) / 2;
    const maxY = ((atScale - 1) * el.clientHeight) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, next.x)),
      y: Math.max(-maxY, Math.min(maxY, next.y)),
    };
  }, []);

  const zoomTo = useCallback(
    (next: number) => {
      const clamped = Math.max(1, Math.min(MAX_ZOOM, next));
      setScale(clamped);
      setOffset((o) => (clamped === 1 ? { x: 0, y: 0 } : clampOffset(o, clamped)));
    },
    [clampOffset],
  );

  // Wheel zoom needs a non-passive listener so the page does not scroll while
  // the operator is zooming a tile. Ref indirection keeps it registered once.
  const scaleRef = useRef(1);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const wheelHandler = useRef<(e: WheelEvent) => void>(() => undefined);
  wheelHandler.current = (e: WheelEvent) => {
    const el = frameRef.current;
    if (!el || dead) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const cx = e.clientX - rect.left - rect.width / 2;
    const cy = e.clientY - rect.top - rect.height / 2;
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    const prev = scaleRef.current;
    const next = Math.max(1, Math.min(MAX_ZOOM, prev * factor));
    if (next === prev) return;
    const ratio = next / prev;
    setScale(next);
    setOffset(next === 1 ? { x: 0, y: 0 } : clampOffset({ x: offsetRef.current.x - cx * (ratio - 1), y: offsetRef.current.y - cy * (ratio - 1) }, next));
  };
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => wheelHandler.current(e);
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  async function toggleAudio() {
    if (audioOn) {
      setAudioOn(false);
      setAudioSrc('');
      return;
    }
    setAudioBusy(true);
    setAudioError(false);
    try {
      const d = await apiJson<{ token?: string }>(`/cameras/${cameraId}/playback-token`);
      if (!d?.token) throw new Error('no token');
      setAudioSrc(`${API_BASE}/cameras/${cameraId}/audio?t=${encodeURIComponent(d.token)}`);
      setAudioOn(true);
    } catch {
      setAudioError(true);
    } finally {
      setAudioBusy(false);
    }
  }

  // Draw the current MJPEG frame into an offscreen canvas so MediaRecorder
  // can capture the live picture without a server-side transcode. MJPEG
  // updates the <img> in place and browsers do not reliably fire `load` per
  // frame, so recording pumps a requestAnimationFrame loop instead.
  function drawFrame() {
    const img = imgRef.current;
    if (!img || !img.naturalWidth) return;
    if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
    const canvas = canvasRef.current;
    const maxW = 1280;
    const ratio = Math.min(1, maxW / img.naturalWidth);
    const w = Math.round(img.naturalWidth * ratio);
    const h = Math.round(img.naturalHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    try {
      canvas.getContext('2d')?.drawImage(img, 0, 0, w, h);
    } catch {
      /* tainted canvas (missing CORS header): never break the live view */
    }
  }

  function startRecording() {
    if (recordingRef.current || dead) return;
    setRecordError(false);
    drawFrame();
    if (!canvasRef.current) {
      return;
    }
    try {
      const stream = canvasRef.current.captureStream(8);
      const audio = audioRef.current;
      if (audioOn && audio) {
        try {
          const capture = (audio as HTMLAudioElement & { captureStream?: () => MediaStream }).captureStream;
          capture?.().getAudioTracks().forEach((t) => stream.addTrack(t));
        } catch {
          /* video-only recording is still useful */
        }
      }
      const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
      const mimeType = candidates.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type });
        const url = URL.createObjectURL(blob);
        setClip((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url, name: `camera-${cameraId}-${new Date().toISOString().replace(/[:.]/g, '-')}.${type.includes('mp4') ? 'mp4' : 'webm'}` };
        });
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start(1000);
      recorderRef.current = recorder;
      recordingRef.current = true;
      const pump = () => {
        if (!recordingRef.current) return;
        drawFrame();
        rafRef.current = requestAnimationFrame(pump);
      };
      rafRef.current = requestAnimationFrame(pump);
      setRecording(true);
      setSeconds(0);
    } catch {
      setRecordError(true);
    }
  }

  function stopRecording() {
    recordingRef.current = false;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
  }

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  useEffect(() => {
    return () => {
      recordingRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      recorderRef.current?.stop();
      setClip((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return null;
      });
    };
  }, []);

  const zoomed = scale > 1;

  return (
    <div className="space-y-2">
      {src && !dead && (
        <div
          ref={frameRef}
          className="relative overflow-hidden rounded-lg border border-border bg-black"
          style={{ touchAction: zoomed ? 'none' : undefined, cursor: zoomed ? 'grab' : undefined }}
          onPointerDown={(e) => {
            if (!zoomed) return;
            dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            setOffset(clampOffset({ x: d.ox + (e.clientX - d.x), y: d.oy + (e.clientY - d.y) }, scale));
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={src}
            alt={tr('player.mjpegAlt', { id: cameraId })}
            crossOrigin="anonymous"
            className="w-full select-none"
            draggable={false}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transition: dragRef.current ? 'none' : 'transform 80ms ease-out' }}
            onLoad={() => {
              setFrameReady(true);
              drawFrame();
            }}
            onError={() => void onImgError()}
          />
          <div
            className="absolute bottom-2 left-2 z-10 flex items-center gap-0.5 rounded bg-black/55 p-0.5 text-white"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" title={tr('player.zoomOut')} aria-label={tr('player.zoomOut')} className="rounded p-1 hover:bg-white/20 disabled:opacity-40" disabled={scale <= 1} onClick={() => zoomTo(scale / ZOOM_STEP)}>
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="min-w-8 text-center text-[11px] tabular-nums">{scale.toFixed(1)}×</span>
            <button type="button" title={tr('player.zoomIn')} aria-label={tr('player.zoomIn')} className="rounded p-1 hover:bg-white/20 disabled:opacity-40" disabled={scale >= MAX_ZOOM} onClick={() => zoomTo(scale * ZOOM_STEP)}>
              <ZoomIn className="h-4 w-4" />
            </button>
            <button type="button" title={tr('player.zoomReset')} aria-label={tr('player.zoomReset')} className="rounded p-1 hover:bg-white/20 disabled:opacity-40" disabled={!zoomed} onClick={() => zoomTo(1)}>
              <RotateCcw className="h-4 w-4" />
            </button>
            <span className="mx-1 h-4 w-px bg-white/30" />
            <button
              type="button"
              title={audioOn ? tr('player.soundOff') : tr('player.soundOn')}
              aria-label={audioOn ? tr('player.soundOff') : tr('player.soundOn')}
              className="rounded p-1 hover:bg-white/20 disabled:opacity-40"
              disabled={audioBusy}
              onClick={() => void toggleAudio()}
            >
              {audioOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              title={recording ? tr('player.stopRecording') : frameReady ? tr('player.record') : tr('player.recordWaiting')}
              aria-label={recording ? tr('player.stopRecording') : tr('player.record')}
              className={`rounded p-1 hover:bg-white/20 disabled:opacity-40 ${recording ? 'text-red-400' : ''}`}
              disabled={!recording && !frameReady}
              onClick={() => (recording ? stopRecording() : startRecording())}
            >
              {recording ? <Square className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
            </button>
            {recording && <span className="px-1 text-[11px] tabular-nums text-red-300">{formatClock(seconds)}</span>}
            <span className="mx-1 h-4 w-px bg-white/30" />
            <select
              value={quality}
              onChange={(e) => chooseQuality(e.target.value as LiveQuality)}
              title={tr('player.quality')}
              aria-label={tr('player.quality')}
              className="rounded bg-black/40 px-1 py-0.5 text-[11px] text-white outline-none"
            >
              <option value="low">{tr('player.qualityLow')}</option>
              <option value="medium">{tr('player.qualityMedium')}</option>
              <option value="high">{tr('player.qualityHigh')}</option>
            </select>
          </div>
          {audioOn && (
            <audio
              ref={audioRef}
              src={audioSrc}
              autoPlay
              onError={() => {
                setAudioOn(false);
                setAudioSrc('');
                setAudioError(true);
              }}
            />
          )}
        </div>
      )}
      {audioError && <p className="text-xs text-muted-foreground">{tr('player.soundUnavailable')}</p>}
      {recordError && <p className="text-xs text-muted-foreground">{tr('player.recordUnavailable')}</p>}
      {clip && (
        <div className="space-y-1 rounded-lg border border-border p-2">
          <video src={clip.url} controls className="w-full rounded" />
          <div className="flex items-center justify-between gap-2 text-xs">
            <a href={clip.url} download={clip.name} className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
              <Download className="h-3.5 w-3.5" /> {tr('player.downloadRecording')}
            </a>
            <button
              type="button"
              className="text-muted-foreground underline-offset-4 hover:underline"
              onClick={() => {
                URL.revokeObjectURL(clip.url);
                setClip(null);
              }}
            >
              {tr('player.discardRecording')}
            </button>
          </div>
        </div>
      )}
      {dead && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{tr('watch.unavailable')}</p>
          <button
            type="button"
            className="text-sm text-primary underline-offset-4 hover:underline"
            onClick={() => {
              setDead(false);
              setReminted(false);
              qc.invalidateQueries({ queryKey: ['cameras', cameraId, 'mjpeg-token'] }).catch(() => setDead(true));
            }}
          >
            {tr('watch.retry')}
          </button>
        </div>
      )}
    </div>
  );
}

function formatClock(total: number): string {
  const m = Math.floor(total / 60).toString().padStart(2, '0');
  const s = (total % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

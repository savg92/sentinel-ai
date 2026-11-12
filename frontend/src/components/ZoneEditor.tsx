'use client';
import { useState } from 'react';
import { useMjpegToken } from '../lib/queries/stream';
import { useLocale } from './LocaleProvider';
import { Button } from './ui/button';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

export type Point = [number, number];

/**
 * Click-to-draw polygon editor over the live camera picture (FR-RES-01).
 * Coordinates are normalized 0-1, so the polygon maps onto the real frame
 * regardless of display size or camera aspect ratio.
 */
export function ZoneEditor({
  value,
  onChange,
  cameraId,
}: {
  value: Point[];
  onChange: React.Dispatch<React.SetStateAction<Point[]>>;
  /** When set, the live MJPEG frame is drawn behind the polygon overlay. */
  cameraId?: string;
}) {
  const [hover, setHover] = useState<Point | null>(null);
  const [closed, setClosed] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  const { tr } = useLocale();
  const { data } = useMjpegToken(cameraId ?? '');
  const W = 640;
  const H = Math.max(1, Math.round(W / aspect));
  const feedUrl = cameraId && data?.token ? `${API_BASE}/cameras/${cameraId}/mjpeg?t=${encodeURIComponent(data.token)}` : '';

  function pos(e: React.MouseEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  }

  function nearFirst(p: Point): boolean {
    if (value.length < 3) return false;
    const [fx, fy] = value[0];
    return Math.hypot(p[0] - fx, p[1] - fy) < 0.035;
  }

  function draw(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Transparent canvas: the camera image (or the dark container behind it)
    // shows through, while the polygon stays crisp.
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pts = !closed && hover ? [...value, hover] : value;
    if (pts.length > 0) {
      ctx.strokeStyle = closed ? '#4ade80' : '#4da3ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * canvas.width, pts[0][1] * canvas.height);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x * canvas.width, y * canvas.height);
      if (closed || (!hover && value.length > 2)) ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = '#ff5a5a';
      for (const [x, y] of value) {
        ctx.beginPath();
        ctx.arc(x * canvas.width, y * canvas.height, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function clickPoint(p: Point) {
    if (closed) {
      setClosed(false);
      onChange((prev) => [...prev, p]);
    } else if (nearFirst(p)) {
      setClosed(true);
    } else {
      onChange((prev) => [...prev, p]);
    }
  }

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-lg border border-border bg-[#111]">
        {feedUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={feedUrl}
            alt={tr('zones.feedAlt')}
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full select-none"
            onLoad={(e) => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              if (naturalWidth && naturalHeight) setAspect(naturalWidth / naturalHeight);
            }}
          />
        )}
        <canvas
          width={W}
          height={H}
          className="relative block w-full cursor-crosshair"
          ref={draw}
          onClick={(e) => {
            const p = pos(e);
            clickPoint(p);
          }}
          onDoubleClick={() => {
            if (value.length >= 3) setClosed(true);
          }}
          onMouseMove={(e) => setHover(pos(e))}
          onMouseLeave={() => setHover(null)}
        />
        {!feedUrl && <p className="pointer-events-none absolute inset-x-0 top-2 text-center text-xs text-white/60">{tr('zones.feedWaiting')}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onChange((prev) => prev.slice(0, -1))}>{tr('zones.undo')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => { onChange([]); setClosed(false); }}>{tr('zones.clear')}</Button>
        {closed && (
          <Button type="button" variant="secondary" size="sm" onClick={() => setClosed(false)}>{tr('zones.reopen')}</Button>
        )}
        <span className="text-sm text-muted-foreground">
          {closed ? tr('zones.closed') : tr('zones.pointsHint', { n: value.length })} · {tr('zones.closeHint')}
        </span>
      </div>
    </div>
  );
}

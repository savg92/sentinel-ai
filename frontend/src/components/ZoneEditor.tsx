'use client';
import { useState } from 'react';
import { useLocale } from './LocaleProvider';
import { Button } from './ui/button';

export type Point = [number, number];

/** Click-to-draw polygon editor over a 640x360 canvas (FR-RES-01). Coordinates are normalized 0-1. */
export function ZoneEditor({ value, onChange }: { value: Point[]; onChange: React.Dispatch<React.SetStateAction<Point[]>> }) {
  const [hover, setHover] = useState<Point | null>(null);
  const { tr } = useLocale();
  const W = 640;
  const H = 360;

  function pos(e: React.MouseEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  }

  function draw(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W, H);
    const pts = hover ? [...value, hover] : value;
    if (pts.length > 0) {
      ctx.strokeStyle = '#4da3ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * W, pts[0][1] * H);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x * W, y * H);
      if (!hover && value.length > 2) ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = '#ff5a5a';
      for (const [x, y] of value) {
        ctx.beginPath();
        ctx.arc(x * W, y * H, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  return (
    <div className="space-y-3">
      <canvas
        width={W}
        height={H}
        className="w-full cursor-crosshair rounded-lg border border-border"
        ref={draw}
        onClick={(e) => {
          const p = pos(e);
          onChange((prev) => [...prev, p]);
        }}
        onMouseMove={(e) => setHover(pos(e))}
        onMouseLeave={() => setHover(null)}
      />
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onChange((prev) => prev.slice(0, -1))}>{tr('zones.undo')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>{tr('zones.clear')}</Button>
        <span className="text-sm text-muted-foreground">{tr('zones.pointsHint', { n: value.length })}</span>
      </div>
    </div>
  );
}

'use client';
import { useState } from 'react';
import { useLocale } from './LocaleProvider';

export type Point = [number, number];

/** Click-to-draw polygon editor over a 640x360 canvas (FR-RES-01). Coordinates are normalized 0-1. */
export function ZoneEditor({ value, onChange }: { value: Point[]; onChange: (p: Point[]) => void }) {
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
    <div>
      <canvas
        width={W}
        height={H}
        style={{ width: '100%', cursor: 'crosshair' }}
        ref={draw}
        onClick={(e) => onChange([...value, pos(e)])}
        onMouseMove={(e) => setHover(pos(e))}
        onMouseLeave={() => setHover(null)}
      />
      <div style={{ marginTop: 8 }}>
        <button type="button" onClick={() => onChange(value.slice(0, -1))}>{tr('zones.undo')}</button>{' '}
        <button type="button" onClick={() => onChange([])}>{tr('zones.clear')}</button>{' '}
        <span>{tr('zones.pointsHint', { n: value.length })}</span>
      </div>
    </div>
  );
}

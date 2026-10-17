'use client';
import { useCallback, useEffect, useState } from 'react';
import { WebRTCPlayer } from './WebRTCPlayer';

function useNow(): Date | null {
  // Client-only clock: rendering Date during SSR/prerender mismatches the
  // hydrated HTML (React #425/#418/#423), so start null and tick after mount.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const chip = 'pointer-events-none rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-white';

// Every live player gets the same in-frame readout: name top-left, area(s)
// top-right, clock bottom-right. Overlays render ONLY while the stream is
// actually alive — a dead stream must not advertise a name/clock as if the
// picture were running. `onToggleFullscreen` makes the frame itself
// clickable (chips stay pointer-events-none so they never block it).
export function CameraFrame({
  cameraId,
  name,
  areaNames = [],
  fill = false,
  onToggleFullscreen,
  onAliveChange,
}: {
  cameraId: string;
  name: string;
  areaNames?: string[];
  fill?: boolean;
  onToggleFullscreen?: () => void;
  /** Parent hook so it can hide its own fullscreen affordance when dead. */
  onAliveChange?: (alive: boolean) => void;
}) {
  const [alive, setAlive] = useState(false);
  const now = useNow();
  const stamp = now
    ? `${now.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })} ${now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
    : '';
  const onAlive = useCallback(
    (v: boolean) => {
      setAlive(v);
      onAliveChange?.(v);
    },
    [onAliveChange],
  );

  const body = (
    <WebRTCPlayer cameraId={cameraId} onAliveChange={onAlive} />
  );

  return (
    <div
      className={
        fill
          ? 'relative h-full min-h-0 [&>div]:flex [&>div]:h-full [&>div]:flex-col [&_img]:h-full [&_img]:max-h-full [&_img]:w-full [&_img]:object-contain [&_img]:!rounded-none [&_img]:!border-0'
          : 'relative'
      }
      onClick={onToggleFullscreen}
      role={onToggleFullscreen ? 'button' : undefined}
      tabIndex={onToggleFullscreen ? 0 : undefined}
      onKeyDown={
        onToggleFullscreen
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onToggleFullscreen();
              }
            }
          : undefined
      }
      title={onToggleFullscreen && alive ? 'Fullscreen' : undefined}
    >
      {body}
      {alive && (
        <>
          <span className={`${chip} absolute left-2 top-2 max-w-[45%] truncate`}>{name}</span>
          {areaNames.length > 0 && (
            <span className={`${chip} absolute right-2 top-2 max-w-[45%] truncate`}>{areaNames.join(' · ')}</span>
          )}
          <span className={`${chip} absolute bottom-2 right-2 tabular-nums`}>{stamp}</span>
        </>
      )}
    </div>
  );
}
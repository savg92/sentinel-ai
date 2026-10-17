'use client';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiJson } from '../lib/api-client';
import { useMjpegToken } from '../lib/queries/stream';
import { useLocale } from './LocaleProvider';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

// Live view through GET /cameras/:id/mjpeg. Browser <img> tags cannot send
// Authorization headers (and cross-origin cookies are SameSite-blocked), so
// the stream authenticates with a short-lived view token minted over the
// authenticated API and appended as ?t= (HMAC, 10min, camera+site bound).
export function WebRTCPlayer({ cameraId, onAliveChange }: { cameraId: string; onAliveChange?: (alive: boolean) => void }) {
  const [dead, setDead] = useState(false);
  const [reminted, setReminted] = useState(false);
  const { tr } = useLocale();
  const qc = useQueryClient();
  const { data } = useMjpegToken(cameraId);
  const src = data?.token ? `${API_BASE}/cameras/${cameraId}/mjpeg?t=${encodeURIComponent(data.token)}` : '';

  useEffect(() => {
    setDead(false);
    setReminted(false);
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
    onAliveChange?.(!!src && !dead);
  }, [src, dead, onAliveChange]);

  return (
    <div className="space-y-2">
      {src && !dead && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={tr('player.mjpegAlt', { id: cameraId })}
          className="w-full rounded-lg border border-border"
          onError={() => void onImgError()}
        />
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

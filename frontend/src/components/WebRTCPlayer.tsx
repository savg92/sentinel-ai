'use client';
import { useState } from 'react';
import { useLocale } from './LocaleProvider';

// go2rtc WebRTC player with MJPEG <img> fallback when WebRTC is unavailable (NFR-PERF-02).
export function WebRTCPlayer({ cameraId, webrtcUrl, mjpegUrl }: { cameraId: string; webrtcUrl: string; mjpegUrl: string }) {
  const [failed, setFailed] = useState(false);
  const { tr } = useLocale();
  if (failed) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={mjpegUrl} alt={tr('player.mjpegAlt', { id: cameraId })} className="w-full rounded-lg border border-border" />;
  }
  return (
    <video
      data-webrtc={webrtcUrl}
      data-camera={cameraId}
      controls
      autoPlay
      muted
      playsInline
      className="w-full rounded-lg border border-border"
      onError={() => setFailed(true)}
    />
  );
}

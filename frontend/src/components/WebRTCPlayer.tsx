'use client';
import { useState } from 'react';

// go2rtc WebRTC player with MJPEG <img> fallback when WebRTC is unavailable (NFR-PERF-02).
export function WebRTCPlayer({ cameraId, webrtcUrl, mjpegUrl }: { cameraId: string; webrtcUrl: string; mjpegUrl: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={mjpegUrl} alt={`Camera ${cameraId} (MJPEG fallback)`} style={{ width: '100%' }} />;
  }
  return (
    <video
      data-webrtc={webrtcUrl}
      data-camera={cameraId}
      controls
      autoPlay
      muted
      playsInline
      style={{ width: '100%' }}
      onError={() => setFailed(true)}
    />
  );
}

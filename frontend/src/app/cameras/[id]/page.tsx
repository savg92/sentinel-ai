'use client';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

// FR-API-04: playback proxies Frigate recordings for a camera + time range.
export default function CameraDetail({ params }: { params: { id: string } }) {
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';
  const { tr } = useLocale();
  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('cameras.detail', { id: params.id })}</h1>
      <WebRTCPlayer
        cameraId={params.id}
        webrtcUrl={`http://frigate:8555/webrtc?src=${params.id}`}
        mjpegUrl={`${apiBase}/cameras/${params.id}/mjpeg`}
      />
      <p>{tr('cameras.recordingsNote')}</p>
    </main>
  );
}

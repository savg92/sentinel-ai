'use client';
import { api } from '../../../lib/api';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

// FR-API-04: playback proxies Frigate recordings for a camera + time range.
export default function CameraDetail({ params }: { params: { id: string } }) {
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';
  const { tr } = useLocale();

  async function ptz(action: string) {
    await api(`/cameras/${params.id}/ptz`, { method: 'POST', body: JSON.stringify({ action }) });
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('cameras.detail', { id: params.id })}</h1>
      <WebRTCPlayer
        cameraId={params.id}
        webrtcUrl={`http://frigate:8555/webrtc?src=${params.id}`}
        mjpegUrl={`${apiBase}/cameras/${params.id}/mjpeg`}
      />
      <section>
        <h2>{tr('cameras.ptzTitle')}</h2>
        <div>
          <button onClick={() => ptz('up')}>{tr('cameras.ptzUp')}</button>
        </div>
        <div>
          <button onClick={() => ptz('left')}>{tr('cameras.ptzLeft')}</button>
          <button onClick={() => ptz('stop')}>{tr('cameras.ptzStop')}</button>
          <button onClick={() => ptz('right')}>{tr('cameras.ptzRight')}</button>
        </div>
        <div>
          <button onClick={() => ptz('down')}>{tr('cameras.ptzDown')}</button>
        </div>
      </section>
      <p>{tr('cameras.recordingsNote')}</p>
    </main>
  );
}

'use client';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

// FR-API-04: playback proxies Frigate recordings for a camera + time range.
export default function CameraDetail({ params }: { params: { id: string } }) {
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';
  const { tr } = useLocale();
  const [preset, setPreset] = useState('');
  const [onvifHost, setOnvifHost] = useState('');
  const [onvifUser, setOnvifUser] = useState('');
  const [onvifPass, setOnvifPass] = useState('');
  const [msg, setMsg] = useState('');

  async function ptz(action: string, extra?: Record<string, unknown>) {
    const res = await api(`/cameras/${params.id}/ptz`, { method: 'POST', body: JSON.stringify({ action, ...extra }) });
    if (!res.ok) setMsg(`failed (${res.status})`);
  }

  async function saveOnvif(e: React.FormEvent) {
    e.preventDefault();
    const res = await api(`/cameras/${params.id}`, {
      method: 'PUT',
      body: JSON.stringify({ onvifHost: onvifHost || undefined, onvifUser: onvifUser || undefined, onvifPass: onvifPass || undefined }),
    });
    setMsg(res.ok ? 'OK' : `failed (${res.status})`);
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
        <div>
          <input placeholder={tr('cameras.ptzPresetPh')} value={preset} onChange={(e) => setPreset(e.target.value)} />
          <button onClick={() => ptz('preset', { preset })}>{tr('cameras.ptzGo')}</button>
        </div>
      </section>
      <section>
        <h2>{tr('cameras.onvifTitle')}</h2>
        <form onSubmit={saveOnvif}>
          <input placeholder={tr('cameras.onvifHostPh')} value={onvifHost} onChange={(e) => setOnvifHost(e.target.value)} />
          <input placeholder={tr('cameras.onvifUserPh')} value={onvifUser} onChange={(e) => setOnvifUser(e.target.value)} />
          <input placeholder={tr('cameras.onvifPassPh')} type="password" value={onvifPass} onChange={(e) => setOnvifPass(e.target.value)} />
          <button type="submit">{tr('cameras.saveOnvif')}</button>
        </form>
      </section>
      {msg && <p>{msg}</p>}
      <p>{tr('cameras.recordingsNote')}</p>
    </main>
  );
}

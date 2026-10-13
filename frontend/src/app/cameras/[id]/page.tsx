'use client';
import { useState } from 'react';
import { api, errorMessage } from '../../../lib/api';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';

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
    if (!res.ok) setMsg(await errorMessage(tr, res));
  }

  async function saveOnvif(e: React.FormEvent) {
    e.preventDefault();
    const res = await api(`/cameras/${params.id}`, {
      method: 'PUT',
      body: JSON.stringify({ onvifHost: onvifHost || undefined, onvifUser: onvifUser || undefined, onvifPass: onvifPass || undefined }),
    });
    setMsg(res.ok ? 'OK' : await errorMessage(tr, res));
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('cameras.detail', { id: params.id })}</h1>
      <Card>
        <CardContent className="pt-6">
          <WebRTCPlayer
            cameraId={params.id}
            webrtcUrl={`http://frigate:8555/webrtc?src=${params.id}`}
            mjpegUrl={`${apiBase}/cameras/${params.id}/mjpeg`}
          />
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tr('cameras.ptzTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => ptz('up')}>{tr('cameras.ptzUp')}</Button>
            </div>
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={() => ptz('left')}>{tr('cameras.ptzLeft')}</Button>
              <Button variant="secondary" onClick={() => ptz('stop')}>{tr('cameras.ptzStop')}</Button>
              <Button variant="outline" onClick={() => ptz('right')}>{tr('cameras.ptzRight')}</Button>
            </div>
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => ptz('down')}>{tr('cameras.ptzDown')}</Button>
            </div>
            <div className="flex gap-2 pt-2">
              <Input placeholder={tr('cameras.ptzPresetPh')} value={preset} onChange={(e) => setPreset(e.target.value)} />
              <Button variant="secondary" onClick={() => ptz('preset', { preset })}>{tr('cameras.ptzGo')}</Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{tr('cameras.onvifTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveOnvif} className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="onvif-host">{tr('cameras.onvifHostPh')}</Label>
                <Input id="onvif-host" placeholder={tr('cameras.onvifHostPh')} value={onvifHost} onChange={(e) => setOnvifHost(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="onvif-user">{tr('cameras.onvifUserPh')}</Label>
                <Input id="onvif-user" placeholder={tr('cameras.onvifUserPh')} value={onvifUser} onChange={(e) => setOnvifUser(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="onvif-pass">{tr('cameras.onvifPassPh')}</Label>
                <Input id="onvif-pass" placeholder={tr('cameras.onvifPassPh')} type="password" value={onvifPass} onChange={(e) => setOnvifPass(e.target.value)} />
              </div>
              <Button type="submit">{tr('cameras.saveOnvif')}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      <p className="text-sm text-muted-foreground">{tr('cameras.recordingsNote')}</p>
    </div>
  );
}

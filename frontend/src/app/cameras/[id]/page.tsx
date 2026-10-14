'use client';
import { useState } from 'react';
import { useCamera, usePtzCamera } from '../../../lib/queries/cameras';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';

// FR-API-04: playback proxies Frigate recordings for a camera + time range.
export default function CameraDetail({ params }: { params: { id: string } }) {
  const { tr } = useLocale();
  const [preset, setPreset] = useState('');
  const [msg, setMsg] = useState('');
  const { data: camera, isLoading, error } = useCamera(params.id);
  const ptz = usePtzCamera(params.id);

  async function sendPtz(action: string, extra?: Record<string, unknown>) {
    try {
      await ptz.mutateAsync({ action, ...extra });
      setMsg('OK');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'failed');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{camera ? camera.name : tr('cameras.title')}</h1>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
      ) : error || !camera ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : tr('errors.notFound')}</p>
          </CardContent>
        </Card>
      ) : (
      <>
      <Card>
        <CardContent className="pt-6">
          <WebRTCPlayer cameraId={params.id} />
        </CardContent>
      </Card>
      {camera?.onvifHost && (
        <Card>
          <CardHeader>
            <CardTitle>{tr('cameras.ptzTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => sendPtz('up')}>{tr('cameras.ptzUp')}</Button>
            </div>
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={() => sendPtz('left')}>{tr('cameras.ptzLeft')}</Button>
              <Button variant="secondary" onClick={() => sendPtz('stop')}>{tr('cameras.ptzStop')}</Button>
              <Button variant="outline" onClick={() => sendPtz('right')}>{tr('cameras.ptzRight')}</Button>
            </div>
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => sendPtz('down')}>{tr('cameras.ptzDown')}</Button>
            </div>
            <div className="flex gap-2 pt-2">
              <Input placeholder={tr('cameras.ptzPresetPh')} value={preset} onChange={(e) => setPreset(e.target.value)} />
              <Button variant="secondary" onClick={() => sendPtz('preset', { preset })}>{tr('cameras.ptzGo')}</Button>
            </div>
          </CardContent>
        </Card>
      )}
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      <p className="text-sm text-muted-foreground">{tr('cameras.recordingsNote')}</p>
      </>
      )}
    </div>
  );
}

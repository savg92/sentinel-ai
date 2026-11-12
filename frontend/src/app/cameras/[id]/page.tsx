'use client';
import { useState } from 'react';
import { Plus, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { PlaybackPlayer } from '../../../components/PlaybackPlayer';
import { useCamera, usePtzCamera } from '../../../lib/queries/cameras';
import { useCameraZones, useCreateZone, useDeleteZone } from '../../../lib/queries/zones';
import type { Point } from '../../../components/ZoneEditor';
import { ZoneEditor } from '../../../components/ZoneEditor';
import { CameraFrame } from '../../../components/CameraFrame';
import { OnvifMediaCard } from '../../../components/OnvifMediaCard';
import { useAreas } from '../../../lib/queries/areas';
import { useLocale } from '../../../components/LocaleProvider';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';

// FR-API-04: playback proxies Frigate recordings for a camera + time range.
export default function CameraDetail({ params }: { params: { id: string } }) {
  const { tr } = useLocale();
  const [preset, setPreset] = useState('');
  const [msg, setMsg] = useState('');
  const { data: camera, isLoading, error } = useCamera(params.id);
  const { data: areas = [] } = useAreas();
  const areaNames = (camera?.areaIds ?? [])
    .map((id) => areas.find((a) => a.id === id)?.name)
    .filter((n): n is string => !!n);
  const ptz = usePtzCamera(params.id);
  const { data: zones = [] } = useCameraZones(params.id);
  const createZone = useCreateZone(params.id);
  const deleteZone = useDeleteZone(params.id);
  const [zoneName, setZoneName] = useState('');
  const [zoneMult, setZoneMult] = useState('1.0');
  const [polygon, setPolygon] = useState<Point[]>([]);
  const [showZoneForm, setShowZoneForm] = useState(false);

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
          <CameraFrame cameraId={params.id} name={camera?.name ?? ''} areaNames={areaNames} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('playback.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <PlaybackPlayer cameraId={params.id} frigateKey={camera.frigateId ?? params.id} />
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
            <div className="flex justify-center gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  await sendPtz('zoomIn');
                  setTimeout(() => void sendPtz('stop'), 500);
                }}
              >
                <ZoomIn /> {tr('cameras.ptzZoomIn')}
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  await sendPtz('zoomOut');
                  setTimeout(() => void sendPtz('stop'), 500);
                }}
              >
                <ZoomOut /> {tr('cameras.ptzZoomOut')}
              </Button>
            </div>
            <div className="flex gap-2 pt-2">
              <Input placeholder={tr('cameras.ptzPresetPh')} value={preset} onChange={(e) => setPreset(e.target.value)} />
              <Button variant="secondary" onClick={() => sendPtz('preset', { preset })}>{tr('cameras.ptzGo')}</Button>
            </div>
          </CardContent>
        </Card>
      )}
      {camera && (camera.onvifHost || camera.rtspUrl) && <OnvifMediaCard cameraId={params.id} />}
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      <Card>
        <CardHeader>
          <CardTitle>{tr('zones.detailTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{tr('zones.detailHelp')}</p>
          <div>
            <Button type="button" variant={showZoneForm ? 'outline' : 'default'} onClick={() => setShowZoneForm((v) => !v)}>
              <Plus /> {showZoneForm ? tr('zones.cancel') : tr('zones.newButton')}
            </Button>
          </div>
          {zones.length > 0 && (
            <ul className="divide-y divide-border">
              {zones.map((z) => (
                <li key={z.id} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2">
                    <span className="font-medium">{z.name}</span>
                    <Badge variant="secondary">×{z.threatMultiplier}</Badge>
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => deleteZone.mutateAsync(z.id)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {showZoneForm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (polygon.length < 3 || !zoneName.trim()) return;
              await createZone.mutateAsync({ name: zoneName.trim(), polygonCoords: polygon, threatMultiplier: Number(zoneMult) || 1.0 });
              setZoneName('');
              setPolygon([]);
              setShowZoneForm(false);
            }}
            className="space-y-3"
          >
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="dz-name">{tr('zones.namePh')}</Label>
                <Input id="dz-name" value={zoneName} onChange={(e) => setZoneName(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="dz-mult">{tr('zones.multPh')}</Label>
                <Input id="dz-mult" value={zoneMult} onChange={(e) => setZoneMult(e.target.value)} />
              </div>
            </div>
            <ZoneEditor value={polygon} onChange={setPolygon} cameraId={params.id} />
            <Button type="submit" disabled={polygon.length < 3 || !zoneName.trim()}>{tr('zones.create')}</Button>
          </form>
          )}
        </CardContent>
      </Card>
      </>
      )}
    </div>
  );
}

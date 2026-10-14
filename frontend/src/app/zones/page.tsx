'use client';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useCameras } from '../../lib/queries/cameras';
import { useCameraZones, useCreateZone, useDeleteZone } from '../../lib/queries/zones';
import type { Point } from '../../components/ZoneEditor';
import { ZoneEditor } from '../../components/ZoneEditor';
import { useLocale } from '../../components/LocaleProvider';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

export default function ZonesPage() {
  const { data: cameras = [] } = useCameras();
  const [cameraId, setCameraId] = useState('');
  const { data: zones = [] } = useCameraZones(cameraId);
  const createZone = useCreateZone(cameraId);
  const deleteZone = useDeleteZone(cameraId);
  const [name, setName] = useState('');
  const [multiplier, setMultiplier] = useState('1.0');
  const [polygon, setPolygon] = useState<Point[]>([]);
  const [msg, setMsg] = useState('');
  const { tr } = useLocale();

  useEffect(() => {
    if (!cameraId && cameras.length > 0) setCameraId(cameras[0].id);
  }, [cameras, cameraId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!cameraId) {
      setMsg(tr('errors.siteForbidden'));
      return;
    }
    if (polygon.length < 3) return;
    try {
      await createZone.mutateAsync({ name, polygonCoords: polygon, threatMultiplier: Number(multiplier) || 1.0 });
      setName('');
      setPolygon([]);
      setMsg('');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'failed');
    }
  }

  async function remove(id: string) {
    await deleteZone.mutateAsync(id).catch(() => null);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('zones.title')}</h1>
        <select
          value={cameraId}
          onChange={(e) => setCameraId(e.target.value)}
          className="flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <Card>
        <CardContent className="pt-6">
          <ul className="divide-y divide-border">
            {zones.map((z) => (
              <li key={z.id} className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{z.name}</span>
                  <Badge variant="secondary">×{z.threatMultiplier}</Badge>
                  <span className="text-sm text-muted-foreground">({z.polygonCoords.length} pts)</span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => remove(z.id)}>
                  <Trash2 /> {tr('zones.delete')}
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('zones.newTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="zone-name">{tr('zones.namePh')}</Label>
                <Input id="zone-name" placeholder={tr('zones.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="zone-mult">{tr('zones.multPh')}</Label>
                <Input id="zone-mult" placeholder={tr('zones.multPh')} value={multiplier} onChange={(e) => setMultiplier(e.target.value)} />
              </div>
            </div>
            <ZoneEditor value={polygon} onChange={setPolygon} />
            <Button type="submit" disabled={polygon.length < 3 || !name || !cameraId}>
              <Plus /> {tr('zones.create')}
            </Button>
            {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
            {!cameraId && <p className="text-sm text-muted-foreground">{tr('errors.siteForbidden')}</p>}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

'use client';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { ZoneEditor, type Point } from '../../components/ZoneEditor';
import { useLocale } from '../../components/LocaleProvider';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

interface Camera {
  id: string;
  name: string;
}
interface Zone {
  id: string;
  cameraId: string;
  name: string;
  polygonCoords: Point[];
  threatMultiplier: number;
}

export default function ZonesPage() {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [zones, setZones] = useState<Zone[]>([]);
  const [name, setName] = useState('');
  const [multiplier, setMultiplier] = useState('1.0');
  const [polygon, setPolygon] = useState<Point[]>([]);
  const [msg, setMsg] = useState('');
  const { tr } = useLocale();

  useEffect(() => {
    api('/cameras')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        const list = Array.isArray(d) ? d : [];
        setCameras(list);
        if (list.length > 0) setCameraId(list[0].id);
      })
      .catch(() => setCameras([]));
  }, []);

  useEffect(() => {
    if (!cameraId) return;
    api(`/cameras/${cameraId}/zones`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setZones(Array.isArray(d) ? d : []))
      .catch(() => setZones([]));
  }, [cameraId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!cameraId) {
      setMsg(tr('errors.siteForbidden'));
      return;
    }
    if (polygon.length < 3) return;
    const res = await api(`/cameras/${cameraId}/zones`, {
      method: 'POST',
      body: JSON.stringify({ name, polygonCoords: polygon, threatMultiplier: Number(multiplier) || 1.0 }),
    });
    if (res.ok) {
      const created = (await res.json()) as Zone;
      setZones((z) => [...z, created]);
      setName('');
      setPolygon([]);
      setMsg('');
    } else {
      setMsg(await errorMessage(tr, res));
    }
  }

  async function remove(id: string) {
    const res = await api(`/zones/${id}`, { method: 'DELETE' });
    if (res.ok) setZones((z) => z.filter((zone) => zone.id !== id));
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

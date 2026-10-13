'use client';
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

interface Camera {
  id: string;
  name: string;
  sourceType: string;
}

// FR-API-03: add a camera via RTSP/ONVIF details, provisioned into Frigate without manual config edits.
export default function CamerasPage() {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [name, setName] = useState('');
  const [rtspUrl, setRtspUrl] = useState('');
  const [sourceType, setSourceType] = useState('rtsp');
  const [msg, setMsg] = useState('');
  const { tr } = useLocale();

  useEffect(() => {
    api('/cameras')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCameras(Array.isArray(d) ? d : []))
      .catch(() => setCameras([]));
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/cameras', { method: 'POST', body: JSON.stringify({ name, rtspUrl, sourceType }) });
    if (res.ok) {
      const cam = (await res.json()) as Camera;
      setCameras((c) => [...c, cam]);
      setName('');
      setRtspUrl('');
      setSourceType('rtsp');
      setMsg('');
    } else {
      setMsg(await errorMessage(tr, res));
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('cameras.title')}</h1>
      <Card>
        <CardContent className="pt-6">
          <ul className="divide-y divide-border">
            {cameras.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-3">
                <a href={`/cameras/${c.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {c.name}
                </a>
                <span className="text-sm text-muted-foreground">({c.sourceType})</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('cameras.addTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={add} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cam-name">{tr('cameras.namePh')}</Label>
              <Input id="cam-name" placeholder={tr('cameras.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cam-rtsp">RTSP</Label>
              <Input id="cam-rtsp" placeholder={tr('cameras.rtspPh')} value={rtspUrl} onChange={(e) => setRtspUrl(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cam-source">{tr('cameras.sourceLabel')}</Label>
              <select
                id="cam-source"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className="flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="rtsp">{tr('cameras.sourceRtsp')}</option>
                <option value="onvif">{tr('cameras.sourceOnvif')}</option>
                <option value="usb">{tr('cameras.sourceUsb')}</option>
                <option value="thermal">{tr('cameras.sourceThermal')}</option>
              </select>
            </div>
            <div className="flex items-end gap-3">
              <Button type="submit">
                <Plus /> {tr('cameras.add')}
              </Button>
              {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

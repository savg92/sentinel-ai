'use client';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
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
  name: string;
}
interface Rule {
  id: string;
  name: string;
  cameraId: string | null;
  zoneId: string | null;
  objectType: string;
  timeStart: string | null;
  timeEnd: string | null;
  minThreatScore: number;
  enabled: boolean;
}

const controlClass =
  'flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

export default function RulesPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [name, setName] = useState('');
  const [cameraId, setCameraId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [objectType, setObjectType] = useState('person');
  const [timeStart, setTimeStart] = useState('');
  const [timeEnd, setTimeEnd] = useState('');
  const [minScore, setMinScore] = useState('0');
  const [msg, setMsg] = useState('');
  const { tr } = useLocale();

  useEffect(() => {
    api('/rules')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setRules(Array.isArray(d) ? d : []))
      .catch(() => setRules([]));
    api('/cameras')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCameras(Array.isArray(d) ? d : []))
      .catch(() => setCameras([]));
  }, []);

  useEffect(() => {
    if (!cameraId) {
      setZones([]);
      return;
    }
    api(`/cameras/${cameraId}/zones`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setZones(Array.isArray(d) ? d : []))
      .catch(() => setZones([]));
  }, [cameraId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/rules', {
      method: 'POST',
      body: JSON.stringify({
        name,
        cameraId: cameraId || undefined,
        zoneId: zoneId || undefined,
        objectType,
        timeStart: timeStart || undefined,
        timeEnd: timeEnd || undefined,
        minThreatScore: Number(minScore) || 0,
      }),
    });
    if (res.ok) {
      const created = (await res.json()) as Rule;
      setRules((r) => [...r, created]);
      setName('');
      setMsg('');
    } else {
      setMsg(await errorMessage(tr, res));
    }
  }

  async function toggle(rule: Rule) {
    const res = await api(`/rules/${rule.id}/enable`, { method: 'PATCH', body: JSON.stringify({ enabled: !rule.enabled }) });
    if (res.ok) setRules((rs) => rs.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)));
  }

  async function remove(id: string) {
    const res = await api(`/rules/${id}`, { method: 'DELETE' });
    if (res.ok) setRules((rs) => rs.filter((r) => r.id !== id));
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('rules.title')}</h1>
      <Card>
        <CardContent className="pt-6">
          <ul className="divide-y divide-border">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={r.enabled ? 'default' : 'secondary'}>{r.enabled ? 'on' : 'off'}</Badge>
                  <strong>{r.name}</strong>
                  <span className="text-muted-foreground">— {r.objectType}</span>
                  {r.timeStart ? <span className="text-muted-foreground">{` ${r.timeStart}–${r.timeEnd}`}</span> : null}
                  <span className="text-muted-foreground">min {r.minThreatScore}</span>
                </span>
                <span className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => toggle(r)}>{r.enabled ? tr('rules.disable') : tr('rules.enable')}</Button>
                  <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>
                    <Trash2 /> {tr('rules.delete')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('rules.newTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rule-name">{tr('rules.namePh')}</Label>
              <Input id="rule-name" placeholder={tr('rules.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-object">object</Label>
              <select id="rule-object" value={objectType} onChange={(e) => setObjectType(e.target.value)} className={controlClass}>
                <option value="person">{tr('rules.person')}</option>
                <option value="car">{tr('rules.car')}</option>
                <option value="dog">{tr('rules.dog')}</option>
                <option value="cat">{tr('rules.cat')}</option>
                <option value="doorbell">{tr('rules.doorbell')}</option>
                <option value="*">{tr('rules.any')}</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-camera">camera</Label>
              <select id="rule-camera" value={cameraId} onChange={(e) => setCameraId(e.target.value)} className={controlClass}>
                <option value="">{tr('rules.allCameras')}</option>
                {cameras.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-zone">zone</Label>
              <select id="rule-zone" value={zoneId} onChange={(e) => setZoneId(e.target.value)} className={controlClass}>
                <option value="">{tr('rules.allZones')}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>{z.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-start">start</Label>
              <Input id="rule-start" type="time" value={timeStart} onChange={(e) => setTimeStart(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-end">end</Label>
              <Input id="rule-end" type="time" value={timeEnd} onChange={(e) => setTimeEnd(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-min">{tr('rules.minScorePh')}</Label>
              <Input id="rule-min" placeholder={tr('rules.minScorePh')} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
            </div>
            <div className="flex items-end gap-3">
              <Button type="submit">
                <Plus /> {tr('rules.create')}
              </Button>
              {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

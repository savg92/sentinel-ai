'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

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
    <main>
      <LanguageSwitch />
      <h1>{tr('rules.title')}</h1>
      <ul>
        {rules.map((r) => (
          <li key={r.id}>
            [{r.enabled ? 'on' : 'off'}] <strong>{r.name}</strong> — {r.objectType}
            {r.timeStart ? ` ${r.timeStart}–${r.timeEnd}` : ''} min {r.minThreatScore}{' '}
            <button onClick={() => toggle(r)}>{r.enabled ? tr('rules.disable') : tr('rules.enable')}</button>{' '}
            <button onClick={() => remove(r.id)}>{tr('rules.delete')}</button>
          </li>
        ))}
      </ul>
      <h2>{tr('rules.newTitle')}</h2>
      <form onSubmit={create}>
        <input placeholder={tr('rules.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={objectType} onChange={(e) => setObjectType(e.target.value)}>
          <option value="person">{tr('rules.person')}</option>
          <option value="car">{tr('rules.car')}</option>
          <option value="dog">{tr('rules.dog')}</option>
          <option value="cat">{tr('rules.cat')}</option>
          <option value="doorbell">{tr('rules.doorbell')}</option>
          <option value="*">{tr('rules.any')}</option>
        </select>
        <select value={cameraId} onChange={(e) => setCameraId(e.target.value)}>
          <option value="">{tr('rules.allCameras')}</option>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
          <option value="">{tr('rules.allZones')}</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>{z.name}</option>
          ))}
        </select>
        <input type="time" value={timeStart} onChange={(e) => setTimeStart(e.target.value)} />
        <input type="time" value={timeEnd} onChange={(e) => setTimeEnd(e.target.value)} />
        <input placeholder={tr('rules.minScorePh')} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
        <button type="submit">{tr('rules.create')}</button>
      </form>
    </main>
  );
}

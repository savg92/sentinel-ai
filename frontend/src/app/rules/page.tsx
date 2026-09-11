'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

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
      <h1>Rules (FR-RES-02)</h1>
      <ul>
        {rules.map((r) => (
          <li key={r.id}>
            [{r.enabled ? 'on' : 'off'}] <strong>{r.name}</strong> — {r.objectType}
            {r.timeStart ? ` ${r.timeStart}–${r.timeEnd}` : ''} min {r.minThreatScore}{' '}
            <button onClick={() => toggle(r)}>{r.enabled ? 'Disable' : 'Enable'}</button>{' '}
            <button onClick={() => remove(r.id)}>Delete</button>
          </li>
        ))}
      </ul>
      <h2>New rule</h2>
      <form onSubmit={create}>
        <input placeholder="Rule name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={objectType} onChange={(e) => setObjectType(e.target.value)}>
          <option value="person">person</option>
          <option value="car">car</option>
          <option value="dog">dog</option>
          <option value="cat">cat</option>
          <option value="*">any (*)</option>
        </select>
        <select value={cameraId} onChange={(e) => setCameraId(e.target.value)}>
          <option value="">All cameras</option>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
          <option value="">All zones</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>{z.name}</option>
          ))}
        </select>
        <input type="time" value={timeStart} onChange={(e) => setTimeStart(e.target.value)} />
        <input type="time" value={timeEnd} onChange={(e) => setTimeEnd(e.target.value)} />
        <input placeholder="Min score" value={minScore} onChange={(e) => setMinScore(e.target.value)} />
        <button type="submit">Create rule</button>
      </form>
    </main>
  );
}

'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { ZoneEditor, type Point } from '../../components/ZoneEditor';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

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
    }
  }

  async function remove(id: string) {
    const res = await api(`/zones/${id}`, { method: 'DELETE' });
    if (res.ok) setZones((z) => z.filter((zone) => zone.id !== id));
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('zones.title')}</h1>
      <label>
        Camera:{' '}
        <select value={cameraId} onChange={(e) => setCameraId(e.target.value)}>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
      <ul>
        {zones.map((z) => (
          <li key={z.id}>
            {z.name} — ×{z.threatMultiplier} ({z.polygonCoords.length} pts){' '}
            <button onClick={() => remove(z.id)}>{tr('zones.delete')}</button>
          </li>
        ))}
      </ul>
      <h2>{tr('zones.newTitle')}</h2>
      <form onSubmit={create}>
        <input placeholder={tr('zones.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder={tr('zones.multPh')} value={multiplier} onChange={(e) => setMultiplier(e.target.value)} />
        <ZoneEditor value={polygon} onChange={setPolygon} />
        <button type="submit" disabled={polygon.length < 3 || !name}>{tr('zones.create')}</button>
      </form>
    </main>
  );
}

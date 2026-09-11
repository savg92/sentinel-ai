'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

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

  useEffect(() => {
    api('/cameras')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCameras(Array.isArray(d) ? d : []))
      .catch(() => setCameras([]));
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/cameras', { method: 'POST', body: JSON.stringify({ name, rtspUrl }) });
    if (res.ok) {
      const cam = (await res.json()) as Camera;
      setCameras((c) => [...c, cam]);
      setName('');
      setRtspUrl('');
    }
  }

  return (
    <main>
      <h1>Cameras</h1>
      <ul>
        {cameras.map((c) => (
          <li key={c.id}>
            <a href={`/cameras/${c.id}`}>{c.name}</a> ({c.sourceType})
          </li>
        ))}
      </ul>
      <h2>Add camera</h2>
      <form onSubmit={add}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="rtsp://…" value={rtspUrl} onChange={(e) => setRtspUrl(e.target.value)} required />
        <button type="submit">Add</button>
      </form>
    </main>
  );
}

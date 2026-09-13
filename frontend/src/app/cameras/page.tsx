'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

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
    }
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('cameras.title')}</h1>
      <ul>
        {cameras.map((c) => (
          <li key={c.id}>
            <a href={`/cameras/${c.id}`}>{c.name}</a> ({c.sourceType})
          </li>
        ))}
      </ul>
      <h2>{tr('cameras.addTitle')}</h2>
      <form onSubmit={add}>
        <input placeholder={tr('cameras.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder={tr('cameras.rtspPh')} value={rtspUrl} onChange={(e) => setRtspUrl(e.target.value)} required />
        <label>
          {tr('cameras.sourceLabel')}{' '}
          <select value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
            <option value="rtsp">{tr('cameras.sourceRtsp')}</option>
            <option value="onvif">{tr('cameras.sourceOnvif')}</option>
            <option value="usb">{tr('cameras.sourceUsb')}</option>
            <option value="thermal">{tr('cameras.sourceThermal')}</option>
          </select>
        </label>
        <button type="submit">{tr('cameras.add')}</button>
      </form>
    </main>
  );
}

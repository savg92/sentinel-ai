'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

interface Profile {
  id: string;
  name: string;
  role: string;
  identityTier: string;
  visitCount: number;
  lastSeen: string | null;
}

const ROLES = ['family', 'friend', 'service', 'unknown'];

export default function FacesPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('family');

  useEffect(() => {
    api('/faces/profiles')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setProfiles(Array.isArray(d) ? d : []))
      .catch(() => setProfiles([]));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/faces/profiles', { method: 'POST', body: JSON.stringify({ name, role }) });
    if (res.ok) {
      const created = (await res.json()) as Profile;
      setProfiles((p) => [...p, created]);
      setName('');
    }
  }

  return (
    <main>
      <h1>Face profiles (FR-FRS-05)</h1>
      <nav><a href="/faces/review">Review queue</a></nav>
      <ul>
        {profiles.map((p) => (
          <li key={p.id}>
            <a href={`/faces/${p.id}`}>{p.name}</a> ({p.role}/{p.identityTier}) — {p.visitCount} visits
          </li>
        ))}
      </ul>
      <h2>New profile</h2>
      <form onSubmit={create}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <button type="submit">Create</button>
      </form>
    </main>
  );
}

'use client';
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useLocale } from '../../components/LocaleProvider';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

interface Profile {
  id: string;
  name: string;
  role: string;
  identityTier: string;
  visitCount: number;
  lastSeen: string | null;
}

const ROLES = ['family', 'friend', 'service', 'unknown'];
const controlClass =
  'flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

export default function FacesPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('family');
  const [msg, setMsg] = useState('');
  const { tr } = useLocale();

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
      setMsg('');
    } else {
      setMsg(await errorMessage(tr, res));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('faces.title')}</h1>
        <a href="/faces/review" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          {tr('faces.reviewNav')}
        </a>
      </div>
      <Card>
        <CardContent className="pt-6">
          <ul className="divide-y divide-border">
            {profiles.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-3">
                <a href={`/faces/${p.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {p.name}
                </a>
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span>({p.role})</span>
                  <Badge variant="secondary">{p.identityTier}</Badge>
                  <span>{p.visitCount}</span>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('faces.newTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="face-name">{tr('faces.namePh')}</Label>
              <Input id="face-name" placeholder={tr('faces.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="face-role">role</Label>
              <select id="face-role" value={role} onChange={(e) => setRole(e.target.value)} className={controlClass}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <Button type="submit">
              <Plus /> {tr('faces.create')}
            </Button>
            {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

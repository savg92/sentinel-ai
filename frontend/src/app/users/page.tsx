'use client';
import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

interface Member {
  siteId: string;
  rbacRole: string;
}

interface User {
  id: string;
  username: string;
  mfaEnabled: boolean;
  createdAt: string;
  memberships: Member[];
}

const ROLES = ['Owner', 'Site-Admin', 'Operator', 'Viewer'];
const controlClass =
  'flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [msg, setMsg] = useState('');
  const [inviteUser, setInviteUser] = useState('');
  const [inviteSite, setInviteSite] = useState('');
  const [inviteRole, setInviteRole] = useState('Viewer');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const { tr, locale } = useLocale();

  async function refresh() {
    const res = await api('/users');
    if (res.ok) setUsers((await res.json()) as User[]);
  }

  useEffect(() => {
    refresh().catch(() => setUsers([]));
  }, []);

  async function call(path: string, method: string, body?: unknown) {
    const res = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    setMsg(res.ok ? JSON.stringify(await res.json()) : await errorMessage(tr, res));
    refresh().catch(() => null);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('users.title')}</h1>
      <div className="grid gap-4">
        {users.map((u) => (
          <Card key={u.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
              <div>
                <span className="font-medium">{u.username}</span>{' '}
                <span className="text-sm text-muted-foreground">
                  ({formatDate(locale, u.createdAt)}, MFA {u.mfaEnabled ? '✓' : '—'})
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {u.memberships.length === 0 && (
                    <em className="text-sm text-muted-foreground">{tr('users.noMembers')}</em>
                  )}
                  {u.memberships.map((m) => (
                    <span key={m.siteId} className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-sm">
                      <span className="font-mono text-xs">{m.siteId.slice(0, 8)}</span>
                      <Badge variant="secondary">{m.rbacRole}</Badge>
                      <select
                        id={`role-${u.id}-${m.siteId}`}
                        defaultValue={m.rbacRole}
                        className="h-7 rounded border border-border bg-transparent px-1 text-xs"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          const sel = document.getElementById(`role-${u.id}-${m.siteId}`) as HTMLSelectElement;
                          call(`/users/sites/${m.siteId}/members/${u.id}`, 'PUT', { rbacRole: sel.value });
                        }}
                      >
                        {tr('users.setRole')}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => call(`/users/sites/${m.siteId}/members/${u.id}`, 'DELETE')}>
                        {tr('users.removeMember')}
                      </Button>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => call(`/users/${u.id}/reset-mfa`, 'POST')}>{tr('users.resetMfa')}</Button>
                <Button variant="destructive" size="sm" onClick={() => call(`/users/${u.id}`, 'DELETE')}>{tr('users.delete')}</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tr('users.createTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              call('/users', 'POST', { username: newUsername, password: newPassword }).then(() => {
                setNewUsername('');
                setNewPassword('');
              });
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="space-y-2">
              <Label htmlFor="new-username">{tr('users.userPh')}</Label>
              <Input id="new-username" placeholder={tr('users.userPh')} value={newUsername} onChange={(e) => setNewUsername(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">{tr('users.passwordPh')}</Label>
              <Input id="new-password" placeholder={tr('users.passwordPh')} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
            </div>
            <Button type="submit">
              <UserPlus /> {tr('users.create')}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('users.inviteTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              call(`/users/sites/${inviteSite}/members/${inviteUser}`, 'PUT', { rbacRole: inviteRole });
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="space-y-2">
              <Label htmlFor="invite-user">{tr('users.userPh')}</Label>
              <Input id="invite-user" placeholder={tr('users.userPh')} value={inviteUser} onChange={(e) => setInviteUser(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-site">{tr('site.label')}</Label>
              <Input id="invite-site" placeholder={tr('site.placeholder')} value={inviteSite} onChange={(e) => setInviteSite(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-role">{tr('users.roleLabel')}</Label>
              <select id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className={controlClass}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <Button type="submit">
              <UserPlus /> {tr('users.invite')}
            </Button>
          </form>
        </CardContent>
      </Card>
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
    </div>
  );
}

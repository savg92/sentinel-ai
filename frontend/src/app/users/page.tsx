'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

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

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [msg, setMsg] = useState('');
  const [inviteUser, setInviteUser] = useState('');
  const [inviteSite, setInviteSite] = useState('');
  const [inviteRole, setInviteRole] = useState('Viewer');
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
    setMsg(res.ok ? JSON.stringify(await res.json()) : `failed (${res.status})`);
    refresh().catch(() => null);
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('users.title')}</h1>
      <ul>
        {users.map((u) => (
          <li key={u.id}>
            <strong>{u.username}</strong> ({formatDate(locale, u.createdAt)}, MFA {u.mfaEnabled ? '✓' : '—'})
            <ul>
              {(u.memberships.length === 0 ? [{ siteId: '', rbacRole: '' }] : u.memberships).map((m, i) => (
                <li key={m.siteId || i}>
                  {m.siteId || <em>{tr('users.noMembers')}</em>}{' '}
                  {m.siteId && (
                    <>
                      <select id={`role-${u.id}-${m.siteId}`} defaultValue={m.rbacRole}>
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>{' '}
                      <button
                        onClick={() => {
                          const sel = document.getElementById(`role-${u.id}-${m.siteId}`) as HTMLSelectElement;
                          call(`/users/sites/${m.siteId}/members/${u.id}`, 'PUT', { rbacRole: sel.value });
                        }}
                      >
                        {tr('users.setRole')}
                      </button>{' '}
                      <button onClick={() => call(`/users/sites/${m.siteId}/members/${u.id}`, 'DELETE')}>{tr('users.removeMember')}</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <button onClick={() => call(`/users/${u.id}/reset-mfa`, 'POST')}>{tr('users.resetMfa')}</button>{' '}
            <button onClick={() => call(`/users/${u.id}`, 'DELETE')}>{tr('users.delete')}</button>
          </li>
        ))}
      </ul>
      <h2>{tr('users.inviteTitle')}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          call(`/users/sites/${inviteSite}/members/${inviteUser}`, 'PUT', { rbacRole: inviteRole });
        }}
      >
        <input placeholder={tr('users.userPh')} value={inviteUser} onChange={(e) => setInviteUser(e.target.value)} required />
        <input placeholder={tr('site.placeholder')} value={inviteSite} onChange={(e) => setInviteSite(e.target.value)} required />
        <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <button type="submit">{tr('users.invite')}</button>
      </form>
      {msg && <p>{msg}</p>}
    </main>
  );
}

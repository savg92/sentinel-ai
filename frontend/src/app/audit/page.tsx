'use client';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

interface Entry {
  action: string;
  targetType?: string;
  userId?: string;
  at: string;
}

export default function AuditPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [user, setUser] = useState('');
  const [action, setAction] = useState('');
  const [verdict, setVerdict] = useState('');
  const { tr, locale } = useLocale();

  async function query() {
    const q = new URLSearchParams();
    if (user) q.set('user', user);
    if (action) q.set('action', action);
    const res = await api(`/audit-log?${q.toString()}`);
    if (res.ok) setEntries((await res.json()) as Entry[]);
  }

  async function verify() {
    const res = await api('/audit-log/verify');
    if (!res.ok) {
      setVerdict(`failed (${res.status})`);
      return;
    }
    const body = (await res.json()) as { ok: boolean; checked: number; brokenAt?: string };
    setVerdict(body.ok ? tr('audit.verifyOk', { n: body.checked }) : tr('audit.verifyBad', { id: body.brokenAt ?? '?', n: body.checked }));
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('audit.title')}</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          query().catch(() => setEntries([]));
        }}
      >
        <input placeholder={tr('audit.userPh')} value={user} onChange={(e) => setUser(e.target.value)} />
        <input placeholder={tr('audit.actionPh')} value={action} onChange={(e) => setAction(e.target.value)} />
        <button type="submit">{tr('audit.apply')}</button>{' '}
        <button type="button" onClick={() => verify().catch(() => setVerdict('failed'))}>{tr('audit.verify')}</button>
      </form>
      {verdict && <p>{verdict}</p>}
      {entries.length === 0 ? (
        <p>{tr('audit.empty')}</p>
      ) : (
        <ul>
          {entries.map((e, i) => (
            <li key={i}>
              {formatDate(locale, e.at)} — {e.action}
              {e.targetType ? ` (${e.targetType})` : ''}
              {e.userId ? ` by ${e.userId}` : ''}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

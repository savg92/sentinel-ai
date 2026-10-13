'use client';
import { useState } from 'react';
import { api } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

export default function MfaPage() {
  const [secret, setSecret] = useState('');
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const { tr } = useLocale();

  async function setup() {
    const res = await api('/auth/mfa/setup', { method: 'POST' });
    if (res.ok) {
      const body = (await res.json()) as { secret: string; otpauthUrl: string };
      setSecret(body.secret);
      setUrl(body.otpauthUrl);
      setMsg('');
    } else {
      setMsg(`failed (${res.status})`);
    }
  }

  async function flip(path: 'enable' | 'disable') {
    const res = await api(`/auth/mfa/${path}`, { method: 'POST', body: JSON.stringify({ code }) });
    if (res.ok) {
      setEnabled(path === 'enable');
      setMsg('');
      setCode('');
    } else {
      setMsg(`failed (${res.status})`);
    }
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('mfa.title')}</h1>
      {enabled === true && <p>{tr('mfa.statusOn')}</p>}
      {enabled === false && <p>{tr('mfa.statusOff')}</p>}
      <button onClick={setup}>{tr('mfa.setup')}</button>
      {secret && (
        <>
          <p>{tr('mfa.secretLabel')}: <code>{secret}</code></p>
          <p>{tr('mfa.urlLabel')}: <code>{url}</code></p>
        </>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <input placeholder={tr('auth.mfaPlaceholder')} value={code} onChange={(e) => setCode(e.target.value)} required inputMode="numeric" />
        <button type="button" onClick={() => flip('enable')}>{tr('mfa.enable')}</button>{' '}
        <button type="button" onClick={() => flip('disable')}>{tr('mfa.disable')}</button>
      </form>
      {msg && <p>{msg}</p>}
    </main>
  );
}

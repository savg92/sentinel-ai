'use client';
import { useState } from 'react';
import { api, setAccessToken } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const { tr } = useLocale();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    if (res.ok) {
      const body = (await res.json()) as { accessToken?: string; mfaRequired?: boolean; mfaToken?: string };
      if (body.accessToken) {
        setAccessToken(body.accessToken);
        setMsg(tr('auth.loggedIn'));
      } else if (body.mfaRequired && body.mfaToken) {
        setMfaToken(body.mfaToken);
        setMsg(tr('auth.mfaTitle'));
      }
    } else if (res.status === 401) {
      setMsg(tr('auth.invalid'));
    } else {
      setMsg(tr('auth.failed', { status: res.status }));
    }
  }

  async function submitMfa(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ mfaToken, code: mfaCode }) });
    if (res.ok) {
      const body = (await res.json()) as { accessToken?: string };
      if (body.accessToken) setAccessToken(body.accessToken);
      setMsg(tr('auth.loggedIn'));
      setMfaToken('');
    } else {
      setMsg(tr('auth.invalid'));
    }
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('auth.title')}</h1>
      {!mfaToken ? (
        <form onSubmit={submit}>
          <input placeholder={tr('auth.username')} value={username} onChange={(e) => setUsername(e.target.value)} required />
          <input placeholder={tr('auth.password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button type="submit">{tr('auth.submit')}</button>
        </form>
      ) : (
        <form onSubmit={submitMfa}>
          <input placeholder={tr('auth.mfaPlaceholder')} value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} required inputMode="numeric" />
          <button type="submit">{tr('auth.mfaSubmit')}</button>
        </form>
      )}
      <p>{msg}</p>
    </main>
  );
}

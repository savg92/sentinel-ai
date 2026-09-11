'use client';
import { useState } from 'react';
import { api, setAccessToken } from '../../lib/api';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    if (res.ok) {
      const body = (await res.json()) as { accessToken?: string };
      if (body.accessToken) setAccessToken(body.accessToken);
      setMsg('Logged in.');
    } else {
      setMsg(`Login failed (${res.status}).`);
    }
  }

  return (
    <main>
      <h1>Login</h1>
      <form onSubmit={submit}>
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button type="submit">Login</button>
      </form>
      <p>{msg}</p>
    </main>
  );
}

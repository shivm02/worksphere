'use client';
import { useState } from 'react'; import { useRouter } from 'next/navigation'; import { z } from 'zod'; import { api, session, ApiError } from '@/lib/api';
const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(10, 'Use at least 10 characters') });
export default function Login() {
  const r = useRouter(); const [mode, setMode] = useState<'login' | 'register'>('login'); const [err, setErr] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const p = schema.safeParse(f); if (!p.success) return setErr(Object.fromEntries(p.error.issues.map(i => [String(i.path[0]), i.message])));
    setErr({}); setBusy(true);
    try {
      const t = await api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: JSON.stringify(mode === 'login' ? p.data : { ...p.data, name: f.name, orgName: f.orgName }) });
      session.set(t.accessToken, t.refreshToken);
      const orgs = await api('/orgs'); r.push(`/orgs/${t.orgId ?? orgs.data[0]?.id}`);
    } catch (x) { setErr({ form: x instanceof ApiError ? x.message : 'Could not reach the server. Try again.' }); } finally { setBusy(false); }
  }
  const field = (name: string, label: string, type = 'text') => (<label className="block mb-3"><span className="text-sm font-medium">{label}</span>
    <input name={name} type={type} required aria-invalid={!!err[name]} aria-describedby={`${name}-e`} className="mt-1 w-full rounded border border-[var(--line)] bg-white px-3 py-2" />
    <span id={`${name}-e`} className="text-sm text-[var(--warn)]">{err[name]}</span></label>);
  return (<div className="mx-auto mt-16 max-w-sm"><h1 className="text-2xl font-semibold mb-6">{mode === 'login' ? 'Sign in to WorkSphere' : 'Create your organization'}</h1>
    <form onSubmit={submit} noValidate>{mode === 'register' && <>{field('name', 'Your name')}{field('orgName', 'Organization name')}</>}{field('email', 'Email', 'email')}{field('password', 'Password', 'password')}
      {err.form && <p role="alert" className="mb-3 text-[var(--warn)]">{err.form}</p>}
      <button disabled={busy} className="w-full rounded bg-[var(--accent)] px-3 py-2 text-white disabled:opacity-60">{busy ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create organization'}</button></form>
    <button className="mt-4 text-sm underline" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'New here? Create an organization' : 'Have an account? Sign in'}</button></div>);
}

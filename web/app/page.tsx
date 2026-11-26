'use client';
import { useEffect } from 'react'; import { useRouter } from 'next/navigation'; import { api, session } from '@/lib/api';
export default function Home() {
  const r = useRouter();
  useEffect(() => { (async () => { try { if (!session.hasRefresh) return r.replace('/login'); const orgs = await api('/orgs'); r.replace(orgs.data[0] ? `/orgs/${orgs.data[0].id}` : '/login'); } catch { r.replace('/login'); } })(); }, [r]);
  return <p role="status">Loading…</p>;
}

'use client';
import { use, useState } from 'react'; import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api'; import { navFor, canWrite, canManage, type Role } from '@/lib/nav';
const STATUSES = ['todo', 'in_progress', 'review', 'done'] as const;
type Task = { id: string; title: string; status: typeof STATUSES[number]; version: number; project_id: string };

export default function OrgHome({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params); const qc = useQueryClient();
  const orgs = useQuery({ queryKey: ['orgs'], queryFn: () => api('/orgs') });
  const role = orgs.data?.data.find((o: any) => o.id === orgId)?.role as Role | undefined;
  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => api(`/orgs/${orgId}/projects`), enabled: !!role });
  const tasks = useQuery({ queryKey: ['tasks', orgId], queryFn: () => api(`/orgs/${orgId}/tasks?limit=100`), enabled: !!role });
  const [conflict, setConflict] = useState<{ task: Task; current: Task; wanted: Task['status'] } | null>(null);

  const move = useMutation({
    mutationFn: ({ task, status }: { task: Task; status: Task['status'] }) => api(`/orgs/${orgId}/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ version: task.version, status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks', orgId] }),
    onError: (e, v) => { if (e instanceof ApiError && e.code === 'version_conflict') setConflict({ task: v.task, current: e.details.current, wanted: v.status }); },
  });
  const addProject = useMutation({ mutationFn: (name: string) => api(`/orgs/${orgId}/projects`, { method: 'POST', body: JSON.stringify({ name }) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', orgId] }) });
  const addTask = useMutation({ mutationFn: (v: { projectId: string; title: string }) => api(`/orgs/${orgId}/projects/${v.projectId}/tasks`, { method: 'POST', body: JSON.stringify({ title: v.title }) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks', orgId] }) });

  if (orgs.isLoading) return <p role="status">Loading…</p>;
  if (orgs.error || !role) return <p role="alert">You don’t have access to this organization. <a className="underline" href="/login">Sign in again</a></p>;
  const list: Task[] = tasks.data?.data ?? [];
  return (<div>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3"><h1 className="text-xl font-semibold">Work</h1>
      <nav aria-label="Organization"><ul className="flex gap-4 text-sm">{navFor(role, orgId).map(n => <li key={n.label}><a className="underline" href={n.href}>{n.label}</a></li>)}</ul></nav>
      <span className="text-sm">Signed in as {role.replace('_', ' ')}</span></header>

    {canManage(role) && <form className="my-4 flex gap-2" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const v = new FormData(f).get('name') as string; if (v.trim()) { addProject.mutate(v.trim()); f.reset(); } }}>
      <label className="sr-only" htmlFor="pn">Project name</label><input id="pn" name="name" placeholder="New project name" className="flex-1 rounded border border-[var(--line)] bg-white px-3 py-2" />
      <button className="rounded bg-[var(--accent)] px-3 py-2 text-white">Create project</button></form>}
    {addProject.error && <p role="alert" className="text-[var(--warn)]">{(addProject.error as Error).message}</p>}

    {projects.data?.data.length === 0 && <p className="my-6">No projects yet. {canManage(role) ? 'Create one above to start adding tasks.' : 'Ask a project manager to create one.'}</p>}
    {projects.data?.data.map((p: any) => (<section key={p.id} aria-labelledby={`p-${p.id}`} className="my-6">
      <h2 id={`p-${p.id}`} className="mb-2 text-lg font-medium">{p.name}</h2>
      {canWrite(role) && <form className="mb-3 flex gap-2" onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const v = new FormData(f).get('t') as string; if (v.trim()) { addTask.mutate({ projectId: p.id, title: v.trim() }); f.reset(); } }}>
        <label className="sr-only" htmlFor={`t-${p.id}`}>New task title</label><input id={`t-${p.id}`} name="t" placeholder="Add a task" className="flex-1 rounded border border-[var(--line)] bg-white px-3 py-1.5" /><button className="rounded border border-[var(--accent)] px-3 py-1.5">Add task</button></form>}
      <div className="grid gap-3 md:grid-cols-4">{STATUSES.map(s => (<div key={s} className="rounded border border-[var(--line)] bg-white p-2"><h3 className="mb-2 text-sm font-semibold">{s.replace('_', ' ')}</h3>
        <ul className="space-y-2">{list.filter(t => t.project_id === p.id && t.status === s).map(t => (<li key={t.id} className="rounded border border-[var(--line)] p-2 text-sm">{t.title}
          {canWrite(role) && <select aria-label={`Move “${t.title}”`} className="mt-1 block w-full rounded border border-[var(--line)] text-xs" value={t.status} onChange={e => move.mutate({ task: t, status: e.target.value as Task['status'] })}>{STATUSES.map(x => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</select>}</li>))}</ul></div>))}</div>
    </section>))}

    {tasks.isError && <p role="alert">Couldn’t load tasks. <button className="underline" onClick={() => tasks.refetch()}>Retry</button></p>}
    {conflict && <div role="alertdialog" aria-labelledby="cf" className="fixed inset-x-4 bottom-4 mx-auto max-w-md rounded border border-[var(--warn)] bg-white p-4 shadow">
      <h2 id="cf" className="font-semibold">Someone changed this task first</h2>
      <p className="my-2 text-sm">“{conflict.current.title}” is now <b>{conflict.current.status.replace('_', ' ')}</b>. You were moving it to <b>{conflict.wanted.replace('_', ' ')}</b>.</p>
      <div className="flex gap-2"><button className="rounded bg-[var(--accent)] px-3 py-1.5 text-white" onClick={() => { move.mutate({ task: conflict.current, status: conflict.wanted }); setConflict(null); }}>Apply my change on top</button>
        <button className="rounded border px-3 py-1.5" onClick={() => { setConflict(null); qc.invalidateQueries({ queryKey: ['tasks', orgId] }); }}>Keep theirs</button></div></div>}
  </div>);
}

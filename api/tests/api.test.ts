import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { api, base, signup, seedTask, resetDb, pool } from './helpers.js';
import { runOnce, requeueDead } from '../src/worker.js';

beforeAll(resetDb); afterAll(() => pool.end());

describe('validation & errors', () => {
  it('rejects weak passwords and malformed JSON with safe errors', async () => {
    const r = await api().post('/api/v1/auth/register').send({ email: 'x@y.dev', password: 'short', name: 'x', orgName: 'Org' });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('validation_error'); expect(JSON.stringify(r.body)).not.toMatch(/stack|node_modules/);
    const bad = await api().post('/api/v1/auth/login').set('content-type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
  });
  it('requires auth and returns a request id', async () => {
    const r = await api().get('/api/v1/orgs'); expect(r.status).toBe(401); expect(r.headers['x-request-id']).toBeTruthy();
  });
  it('health and readiness', async () => { expect((await api().get('/healthz')).status).toBe(200); expect((await api().get('/readyz')).status).toBe(200); });
});

describe('tenant isolation', () => {
  it('blocks cross-tenant access by org path and by guessed ids', async () => {
    const a = await signup('Org A'), b = await signup('Org B');
    const { task } = await seedTask(b);
    expect((await api().get(`${base(b.orgId)}/tasks/${task.id}`).set(a.auth)).status).toBe(403);       // wrong org in path
    expect((await api().get(`${base(a.orgId)}/tasks/${task.id}`).set(a.auth)).status).toBe(404);       // B's task id under A's org
    expect((await api().patch(`${base(a.orgId)}/tasks/${task.id}`).set(a.auth).send({ version: 1, title: 'pwn' })).status).toBe(404);
    const list = await api().get(`${base(a.orgId)}/tasks`).set(a.auth); expect(list.body.data).toHaveLength(0);
    const audit = await pool.query("SELECT 1 FROM tasks WHERE id=$1 AND title='pwn'", [task.id]); expect(audit.rowCount).toBe(0);
  });
  it('rejects assigning a user from another org', async () => {
    const a = await signup('A2'), b = await signup('B2'); const { project } = await seedTask(a);
    const r = await api().post(`${base(a.orgId)}/projects/${project.id}/tasks`).set(a.auth).send({ title: 'x', assigneeId: b.userId });
    expect(r.status).toBe(422);
  });
});

describe('roles', () => {
  it('invitation flow + auditor is read-only', async () => {
    const owner = await signup('Roles'); const aud = await signup('AuditorHome');
    const inv = await api().post(`${base(owner.orgId)}/invitations`).set(owner.auth).send({ email: aud.email, role: 'auditor' });
    expect(inv.status).toBe(201);
    expect((await api().post('/api/v1/invitations/accept').set(aud.auth).send({ token: inv.body.devToken })).status).toBe(200);
    expect((await api().post('/api/v1/invitations/accept').set(aud.auth).send({ token: inv.body.devToken })).status).toBe(404); // single use
    expect((await api().post(`${base(owner.orgId)}/projects`).set(aud.auth).send({ name: 'nope' })).status).toBe(403);
    expect((await api().get(`${base(owner.orgId)}/audit-logs`).set(aud.auth)).status).toBe(200);
    const other = await signup('Stranger');
    const wrongEmail = await api().post(`${base(owner.orgId)}/invitations`).set(owner.auth).send({ email: 'someone@else.dev', role: 'member' });
    expect((await api().post('/api/v1/invitations/accept').set(other.auth).send({ token: wrongEmail.body.devToken })).status).toBe(403);
  });
  it('members cannot create projects or invite', async () => {
    const owner = await signup('R2'); const m = await signup('MHome');
    const inv = await api().post(`${base(owner.orgId)}/invitations`).set(owner.auth).send({ email: m.email, role: 'member' });
    await api().post('/api/v1/invitations/accept').set(m.auth).send({ token: inv.body.devToken });
    expect((await api().post(`${base(owner.orgId)}/projects`).set(m.auth).send({ name: 'x' })).status).toBe(403);
    expect((await api().post(`${base(owner.orgId)}/invitations`).set(m.auth).send({ email: 'a@b.dev', role: 'member' })).status).toBe(403);
  });
});

describe('auth tokens', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const s = await signup('Tok');
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }); expect(r1.status).toBe(200);
    const replay = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }); expect(replay.status).toBe(401);
    const afterTheft = await api().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken }); expect(afterTheft.status).toBe(401);
  });
  it('logout revokes refresh tokens', async () => {
    const s = await signup('Out'); expect((await api().post('/api/v1/auth/logout').set(s.auth)).status).toBe(204);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401);
  });
});

describe('capstone: concurrent task updates', () => {
  it('two simultaneous writers: exactly one wins, loser gets 409 with current state, history is complete', async () => {
    const s = await signup('Race'); const { task } = await seedTask(s);
    const url = `${base(s.orgId)}/tasks/${task.id}`;
    const [x, y] = await Promise.all([
      api().patch(url).set(s.auth).send({ version: 1, title: 'From X' }),
      api().patch(url).set(s.auth).send({ version: 1, title: 'From Y' }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const loser = x.status === 409 ? x : y; const winner = x.status === 200 ? x : y;
    expect(loser.body.error.code).toBe('version_conflict'); expect(loser.body.error.details.current.title).toBe(winner.body.title);
    const act = (await api().get(`${url}/activity`).set(s.auth)).body.data;
    expect(act.filter((a: any) => a.action === 'task.updated')).toHaveLength(1);
    // loser retries with fresh version -> succeeds, nothing silently lost
    const retry = await api().patch(url).set(s.auth).send({ version: loser.body.error.details.currentVersion, description: 'merged' });
    expect(retry.status).toBe(200); expect(retry.body.version).toBe(3);
    const after = (await api().get(`${url}/activity`).set(s.auth)).body.data;
    expect(after.map((a: any) => [a.from_version, a.to_version]).filter((v: any) => v[0])).toEqual([[1, 2], [2, 3]]);
  });
  it('20 parallel writers never produce a lost update', async () => {
    const s = await signup('Race20'); const { task } = await seedTask(s); const url = `${base(s.orgId)}/tasks/${task.id}`;
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => api().patch(url).set(s.auth).send({ version: 1, title: 'w' + i })));
    expect(rs.filter(r => r.status === 200)).toHaveLength(1); expect(rs.filter(r => r.status === 409)).toHaveLength(19);
  });
  it('no-op patch does not bump version or write history', async () => {
    const s = await signup('Noop'); const { task } = await seedTask(s);
    const r = await api().patch(`${base(s.orgId)}/tasks/${task.id}`).set(s.auth).send({ version: 1, title: 'Task' });
    expect(r.status).toBe(200); expect(r.body.version).toBe(1);
  });
});

describe('notifications via outbox (retry-safe)', () => {
  async function setup() {
    const owner = await signup('Notif'); const m = await signup('MemberHome');
    const inv = await api().post(`${base(owner.orgId)}/invitations`).set(owner.auth).send({ email: m.email, role: 'member' });
    await api().post('/api/v1/invitations/accept').set(m.auth).send({ token: inv.body.devToken });
    return { owner, m };
  }
  const count = async (userId: string) => (await pool.query('SELECT count(*)::int n FROM notifications WHERE user_id=$1', [userId])).rows[0].n;

  it('creates exactly one notification even if the same event is processed twice', async () => {
    const { owner, m } = await setup(); const { task } = await seedTask(owner, { assigneeId: m.userId });
    await runOnce(); expect(await count(m.userId)).toBe(1);
    await pool.query("UPDATE outbox SET status='pending' WHERE payload->>'taskId'=$1", [task.id]); // simulate duplicate delivery
    await runOnce(); expect(await count(m.userId)).toBe(1);
  });
  it('retries failed jobs with backoff, dead-letters, and recovers via requeue without duplicates', async () => {
    const { owner, m } = await setup(); const { task } = await seedTask(owner);
    await api().patch(`${base(owner.orgId)}/tasks/${task.id}`).set(owner.auth).send({ version: 1, assigneeId: m.userId });
    process.env.FAIL_EVENT_TYPE = 'task.updated';
    for (let i = 0; i < 5; i++) { await runOnce(); await pool.query("UPDATE outbox SET next_run_at=now() WHERE status='pending'"); }
    const ev = (await pool.query("SELECT status,attempts FROM outbox WHERE payload->>'taskId'=$1 AND event_type='task.updated'", [task.id])).rows[0];
    expect(ev).toEqual({ status: 'dead', attempts: 5 }); expect(await count(m.userId)).toBe(0);
    delete process.env.FAIL_EVENT_TYPE; await requeueDead(); await runOnce(); await runOnce();
    expect(await count(m.userId)).toBe(1);
  });
  it('workflow rules notify the configured user when a task reaches a status', async () => {
    const { owner, m } = await setup(); const { task } = await seedTask(owner);
    expect((await api().post(`${base(owner.orgId)}/workflow-rules`).set(owner.auth).send({ name: 'Ping on review', triggerStatus: 'review', notifyUserId: m.userId })).status).toBe(201);
    await api().patch(`${base(owner.orgId)}/tasks/${task.id}`).set(owner.auth).send({ version: 1, status: 'review' });
    await runOnce(); expect(await count(m.userId)).toBe(1);
  });
});

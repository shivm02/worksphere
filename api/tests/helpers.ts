import { expect } from 'vitest';
import request from 'supertest'; import pg from 'pg';
import { buildApp } from '../src/app.js'; import { migrate } from '../src/db/migrate.js'; import { pool } from '../src/db/pool.js';
export const app = buildApp(); export const api = () => request(app);
export async function resetDb() {
  const u = new URL(process.env.DATABASE_URL!); const admin = new pg.Client({ connectionString: u.href.replace(u.pathname, '/postgres') }); await admin.connect();
  const db = u.pathname.slice(1);
  await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${db}' AND pid<>pg_backend_pid()`);
  await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.query(`CREATE DATABASE ${db}`); await admin.end();
  await migrate();
}
let n = 0;
export async function signup(orgName = 'Acme') {
  const email = `u${Date.now()}${n++}@test.dev`;
  const r = await api().post('/api/v1/auth/register').send({ email, password: 'correct-horse-battery', name: 'User ' + n, orgName });
  expect(r.status).toBe(201);
  return { ...r.body, email, auth: { Authorization: `Bearer ${r.body.accessToken}` } } as { userId: string; orgId: string; accessToken: string; refreshToken: string; email: string; auth: Record<string, string> };
}
export const base = (orgId: string) => `/api/v1/orgs/${orgId}`;
export async function seedTask(s: Awaited<ReturnType<typeof signup>>, extra: object = {}) {
  const p = await api().post(`${base(s.orgId)}/projects`).set(s.auth).send({ name: 'P' + n++ });
  const t = await api().post(`${base(s.orgId)}/projects/${p.body.id}/tasks`).set(s.auth).send({ title: 'Task', ...extra });
  expect(t.status).toBe(201); return { project: p.body, task: t.body };
}
export { pool };

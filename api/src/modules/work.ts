import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { wrap, requireRole } from '../middleware/core.js';
import { notFound, conflict, AppError } from '../lib/errors.js';
import { orgScoped as org } from './orgs.js';

const uuid = z.string().uuid();
const page = (q: any) => ({ limit: Math.min(Math.max(Number(q.limit ?? 25), 1), 100), offset: Math.max(Number(q.offset ?? 0), 0) });

// ---------- projects & milestones ----------
org.post('/projects', requireRole('owner', 'project_manager'), wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(1).max(120), description: z.string().max(5000).default('') }).parse(req.body);
  const r = await pool.query('INSERT INTO projects(org_id,name,description,created_by) VALUES($1,$2,$3,$4) RETURNING *', [req.orgId, b.name, b.description, req.user!.id]);
  await pool.query('INSERT INTO audit_logs(org_id,actor_id,action,target,request_id) VALUES($1,$2,$3,$4,$5)', [req.orgId, req.user!.id, 'project.created', r.rows[0].id, req.id]);
  res.status(201).json(r.rows[0]);
}));
org.get('/projects', wrap(async (req, res) => {
  const { limit, offset } = page(req.query);
  const r = await pool.query('SELECT * FROM projects WHERE org_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [req.orgId, limit, offset]);
  const t = await pool.query('SELECT count(*)::int n FROM projects WHERE org_id=$1', [req.orgId]);
  res.json({ data: r.rows, page: { limit, offset, total: t.rows[0].n } });
}));
org.post('/projects/:projectId/milestones', requireRole('owner', 'project_manager'), wrap(async (req, res) => {
  const b = z.object({ title: z.string().min(1).max(120), dueDate: z.string().date().optional() }).parse(req.body);
  const p = await pool.query('SELECT 1 FROM projects WHERE id=$1 AND org_id=$2', [uuid.parse(req.params.projectId), req.orgId]);
  if (!p.rowCount) throw notFound('Project');
  const r = await pool.query('INSERT INTO milestones(org_id,project_id,title,due_date) VALUES($1,$2,$3,$4) RETURNING *', [req.orgId, req.params.projectId, b.title, b.dueDate ?? null]);
  res.status(201).json(r.rows[0]);
}));

// ---------- tasks ----------
const TRACKED = ['title', 'description', 'status', 'priority', 'assigneeId', 'dueDate'] as const;
const col: Record<string, string> = { title: 'title', description: 'description', status: 'status', priority: 'priority', assigneeId: 'assignee_id', dueDate: 'due_date' };

org.post('/projects/:projectId/tasks', requireRole('owner', 'project_manager', 'member'), wrap(async (req, res) => {
  const b = z.object({ title: z.string().min(1).max(200), description: z.string().max(10000).default(''), priority: z.number().int().min(1).max(4).default(2), assigneeId: uuid.nullable().optional(), dueDate: z.string().date().nullable().optional(), parentTaskId: uuid.optional() }).parse(req.body);
  const task = await tx(async c => {
    if (!(await c.query('SELECT 1 FROM projects WHERE id=$1 AND org_id=$2', [uuid.parse(req.params.projectId), req.orgId])).rowCount) throw notFound('Project');
    if (b.assigneeId && !(await c.query('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [req.orgId, b.assigneeId])).rowCount) throw new AppError(422, 'invalid_assignee', 'Assignee is not a member of this organization');
    if (b.parentTaskId && !(await c.query('SELECT 1 FROM tasks WHERE id=$1 AND org_id=$2 AND project_id=$3', [b.parentTaskId, req.orgId, req.params.projectId])).rowCount) throw notFound('Parent task');
    const t = (await c.query('INSERT INTO tasks(org_id,project_id,parent_task_id,title,description,priority,assignee_id,due_date,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
      [req.orgId, req.params.projectId, b.parentTaskId ?? null, b.title, b.description, b.priority, b.assigneeId ?? null, b.dueDate ?? null, req.user!.id])).rows[0];
    await c.query("INSERT INTO activity(org_id,task_id,actor_id,action,to_version,changes) VALUES($1,$2,$3,'task.created',1,$4)", [req.orgId, t.id, req.user!.id, JSON.stringify({ title: b.title })]);
    if (t.assignee_id) await c.query("INSERT INTO outbox(org_id,event_type,dedupe_key,payload) VALUES($1,'task.assigned',$2,$3)", [req.orgId, `task:${t.id}:v1:assigned`, JSON.stringify({ taskId: t.id, userId: t.assignee_id, title: t.title, actorId: req.user!.id })]);
    return t;
  });
  res.status(201).json(task);
}));

org.get('/tasks', wrap(async (req, res) => {
  const { limit, offset } = page(req.query);
  const where = ['org_id=$1']; const args: any[] = [req.orgId];
  for (const [k, c] of [['status', 'status'], ['assigneeId', 'assignee_id'], ['projectId', 'project_id']] as const)
    if (req.query[k]) { args.push(String(req.query[k])); where.push(`${c}=$${args.length}`); }
  args.push(limit, offset);
  try {
    const r = await pool.query(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
    res.json({ data: r.rows, page: { limit, offset } });
  } catch (e: any) { if (e.code === '22P02') throw new AppError(400, 'validation_error', 'Invalid filter value'); throw e; }
}));

org.get('/tasks/:taskId', wrap(async (req, res) => {
  const t = await pool.query('SELECT * FROM tasks WHERE id=$1 AND org_id=$2', [uuid.parse(req.params.taskId), req.orgId]);
  if (!t.rowCount) throw notFound('Task');
  res.json(t.rows[0]);
}));

/**
 * Concurrency control: optimistic locking. The client sends the `version` it last read.
 * UPDATE ... WHERE version = $expected succeeds for exactly one of two racing writers; the loser gets 409
 * with the current server state so the UI can offer a merge. Activity + outbox rows are written in the same
 * transaction, so history is complete and events are never lost or emitted for a rolled-back change.
 */
org.patch('/tasks/:taskId', requireRole('owner', 'project_manager', 'member'), wrap(async (req, res) => {
  const id = uuid.parse(req.params.taskId);
  const b = z.object({ version: z.number().int().positive(), title: z.string().min(1).max(200).optional(), description: z.string().max(10000).optional(),
    status: z.enum(['todo', 'in_progress', 'review', 'done']).optional(), priority: z.number().int().min(1).max(4).optional(),
    assigneeId: uuid.nullable().optional(), dueDate: z.string().date().nullable().optional() }).strict().parse(req.body);
  const out = await tx(async c => {
    const cur = (await c.query('SELECT * FROM tasks WHERE id=$1 AND org_id=$2', [id, req.orgId])).rows[0];
    if (!cur) throw notFound('Task');
    if (b.assigneeId && !(await c.query('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [req.orgId, b.assigneeId])).rowCount) throw new AppError(422, 'invalid_assignee', 'Assignee is not a member of this organization');
    const changes: Record<string, { from: unknown; to: unknown }> = {}; const sets: string[] = []; const args: any[] = [];
    for (const k of TRACKED) {
      if (b[k] === undefined) continue;
      const before = cur[col[k]] instanceof Date ? cur[col[k]].toISOString().slice(0, 10) : cur[col[k]];
      if (before === b[k]) continue;
      changes[k] = { from: before, to: b[k] }; args.push(b[k]); sets.push(`${col[k]}=$${args.length}`);
    }
    if (!sets.length) return { task: cur, noop: true };
    args.push(id, req.orgId, b.version);
    const upd = await c.query(`UPDATE tasks SET ${sets.join(',')}, version=version+1, updated_at=now() WHERE id=$${args.length - 2} AND org_id=$${args.length - 1} AND version=$${args.length} RETURNING *`, args);
    if (!upd.rowCount) throw conflict('version_conflict', 'Task was modified by someone else', { currentVersion: cur.version, current: cur });
    const t = upd.rows[0];
    await c.query("INSERT INTO activity(org_id,task_id,actor_id,action,from_version,to_version,changes) VALUES($1,$2,$3,'task.updated',$4,$5,$6)", [req.orgId, id, req.user!.id, cur.version, t.version, JSON.stringify(changes)]);
    const ev = { taskId: id, title: t.title, actorId: req.user!.id, changes, assigneeId: t.assignee_id, createdBy: t.created_by };
    await c.query("INSERT INTO outbox(org_id,event_type,dedupe_key,payload) VALUES($1,'task.updated',$2,$3)", [req.orgId, `task:${id}:v${t.version}:updated`, JSON.stringify(ev)]);
    return { task: t, noop: false };
  });
  res.json(out.task);
}));

org.get('/tasks/:taskId/activity', wrap(async (req, res) => {
  const id = uuid.parse(req.params.taskId);
  if (!(await pool.query('SELECT 1 FROM tasks WHERE id=$1 AND org_id=$2', [id, req.orgId])).rowCount) throw notFound('Task');
  res.json({ data: (await pool.query('SELECT id,actor_id,action,from_version,to_version,changes,created_at FROM activity WHERE task_id=$1 AND org_id=$2 ORDER BY id', [id, req.orgId])).rows });
}));

org.post('/tasks/:taskId/comments', requireRole('owner', 'project_manager', 'member'), wrap(async (req, res) => {
  const b = z.object({ body: z.string().min(1).max(5000) }).parse(req.body);
  const id = uuid.parse(req.params.taskId);
  const r = await tx(async c => {
    if (!(await c.query('SELECT 1 FROM tasks WHERE id=$1 AND org_id=$2', [id, req.orgId])).rowCount) throw notFound('Task');
    const cm = (await c.query('INSERT INTO comments(org_id,task_id,author_id,body) VALUES($1,$2,$3,$4) RETURNING *', [req.orgId, id, req.user!.id, b.body])).rows[0];
    await c.query("INSERT INTO activity(org_id,task_id,actor_id,action,changes) VALUES($1,$2,$3,'comment.added',$4)", [req.orgId, id, req.user!.id, JSON.stringify({ commentId: cm.id })]);
    return cm;
  });
  res.status(201).json(r);
}));
org.get('/tasks/:taskId/comments', wrap(async (req, res) => {
  const id = uuid.parse(req.params.taskId);
  res.json({ data: (await pool.query('SELECT * FROM comments WHERE task_id=$1 AND org_id=$2 ORDER BY created_at', [id, req.orgId])).rows });
}));

// workflow rules: when a task enters `triggerStatus`, notify a user
org.post('/workflow-rules', requireRole('owner', 'project_manager'), wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(1).max(100), triggerStatus: z.enum(['todo', 'in_progress', 'review', 'done']), notifyUserId: uuid }).parse(req.body);
  if (!(await pool.query('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [req.orgId, b.notifyUserId])).rowCount) throw new AppError(422, 'invalid_user', 'User is not a member');
  const r = await pool.query('INSERT INTO workflow_rules(org_id,name,trigger_status,action) VALUES($1,$2,$3,$4) RETURNING *', [req.orgId, b.name, b.triggerStatus, JSON.stringify({ type: 'notify', userId: b.notifyUserId })]);
  res.status(201).json(r.rows[0]);
}));

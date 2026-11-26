import { Router } from 'express'; import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { wrap, authenticate, tenant, requireRole, noAuditorWrites } from '../middleware/core.js';
import { newOpaque, sha256 } from '../lib/tokens.js';
import { notFound, forbidden, conflict } from '../lib/errors.js';

export const orgRouter = Router();
orgRouter.use(authenticate);

orgRouter.get('/orgs', wrap(async (req, res) => {
  const r = await pool.query('SELECT o.id,o.name,o.slug,m.role FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=$1 ORDER BY o.name', [req.user!.id]);
  res.json({ data: r.rows });
}));

// accept invitation (any authenticated user whose email matches)
orgRouter.post('/invitations/accept', wrap(async (req, res) => {
  const { token } = z.object({ token: z.string().min(20) }).parse(req.body);
  const out = await tx(async c => {
    const inv = (await c.query('SELECT * FROM invitations WHERE token_hash=$1 FOR UPDATE', [sha256(token)])).rows[0];
    const me = (await c.query('SELECT email FROM users WHERE id=$1', [req.user!.id])).rows[0];
    if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw notFound('Invitation');
    if (inv.email !== me.email) throw forbidden('Invitation was issued to a different email');
    await c.query('INSERT INTO memberships(org_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [inv.org_id, req.user!.id, inv.role]);
    await c.query('UPDATE invitations SET accepted_at=now() WHERE id=$1', [inv.id]);
    await c.query('INSERT INTO audit_logs(org_id,actor_id,action,target,request_id) VALUES($1,$2,$3,$4,$5)', [inv.org_id, req.user!.id, 'invitation.accepted', inv.id, req.id]);
    return { orgId: inv.org_id, role: inv.role };
  });
  res.json(out);
}));

const org = Router({ mergeParams: true });
orgRouter.use('/orgs/:orgId', tenant, noAuditorWrites, org);

org.get('/members', wrap(async (req, res) => {
  const r = await pool.query('SELECT u.id,u.name,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 ORDER BY u.name', [req.orgId]);
  res.json({ data: r.rows });
}));

org.post('/invitations', requireRole('owner'), wrap(async (req, res) => {
  const b = z.object({ email: z.string().email().toLowerCase(), role: z.enum(['project_manager', 'member', 'auditor']) }).parse(req.body);
  const token = newOpaque();
  const r = await pool.query("INSERT INTO invitations(org_id,email,role,token_hash,expires_at) VALUES($1,$2,$3,$4, now() + interval '7 days') RETURNING id,expires_at", [req.orgId, b.email, b.role, sha256(token)]);
  await pool.query('INSERT INTO audit_logs(org_id,actor_id,action,target,request_id) VALUES($1,$2,$3,$4,$5)', [req.orgId, req.user!.id, 'invitation.created', r.rows[0].id, req.id]);
  // Email delivery is a stub: in dev the token is returned so the flow is testable end to end.
  res.status(201).json({ id: r.rows[0].id, expiresAt: r.rows[0].expires_at, ...(process.env.NODE_ENV !== 'production' && { devToken: token }) });
}));

org.post('/teams', requireRole('owner', 'project_manager'), wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(1).max(80) }).parse(req.body);
  const r = await pool.query('INSERT INTO teams(org_id,name) VALUES($1,$2) RETURNING *', [req.orgId, b.name]);
  res.status(201).json(r.rows[0]);
}));
org.get('/teams', wrap(async (req, res) => res.json({ data: (await pool.query('SELECT * FROM teams WHERE org_id=$1 ORDER BY name', [req.orgId])).rows })));

org.get('/audit-logs', requireRole('owner', 'auditor'), wrap(async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 200);
  res.json({ data: (await pool.query('SELECT * FROM audit_logs WHERE org_id=$1 ORDER BY id DESC LIMIT $2', [req.orgId, limit])).rows });
}));

org.get('/notifications', wrap(async (req, res) =>
  res.json({ data: (await pool.query('SELECT id,message,read_at,created_at FROM notifications WHERE org_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 50', [req.orgId, req.user!.id])).rows })));

export { org as orgScoped };

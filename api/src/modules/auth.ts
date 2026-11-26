import { Router } from 'express'; import bcrypt from 'bcryptjs'; import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { wrap, authenticate } from '../middleware/core.js';
import { signAccess, newOpaque, sha256 } from '../lib/tokens.js';
import { config } from '../config.js';
import { unauthorized, conflict } from '../lib/errors.js';

export const authRouter = Router();
const creds = z.object({ email: z.string().email().toLowerCase(), password: z.string().min(10).max(128) });

async function issue(c: { query: Function }, userId: string, admin: boolean, familyId: string) {
  const refresh = newOpaque();
  await c.query('INSERT INTO refresh_tokens(user_id,family_id,token_hash,expires_at) VALUES($1,$2,$3, now() + make_interval(days => $4))', [userId, familyId, sha256(refresh), config.refreshTtlDays]);
  return { accessToken: signAccess({ sub: userId, admin }), refreshToken: refresh };
}

authRouter.post('/register', wrap(async (req, res) => {
  const b = creds.extend({ name: z.string().min(1).max(100), orgName: z.string().min(2).max(100) }).parse(req.body);
  const out = await tx(async c => {
    const u = await c.query('INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) RETURNING id', [b.email, b.name, await bcrypt.hash(b.password, 10)]);
    const slug = b.orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 6);
    const o = await c.query('INSERT INTO organizations(name,slug) VALUES($1,$2) RETURNING id', [b.orgName, slug]);
    await c.query("INSERT INTO memberships(org_id,user_id,role) VALUES($1,$2,'owner')", [o.rows[0].id, u.rows[0].id]);
    await c.query('INSERT INTO audit_logs(org_id,actor_id,action,request_id) VALUES($1,$2,$3,$4)', [o.rows[0].id, u.rows[0].id, 'org.created', req.id]);
    return { userId: u.rows[0].id, orgId: o.rows[0].id, ...(await issue(c, u.rows[0].id, false, crypto.randomUUID())) };
  });
  res.status(201).json(out);
}));

authRouter.post('/login', wrap(async (req, res) => {
  const b = creds.parse(req.body);
  const r = await pool.query('SELECT id,password_hash,is_platform_admin FROM users WHERE email=$1', [b.email]);
  // constant-ish work whether or not the user exists
  const ok = await bcrypt.compare(b.password, r.rows[0]?.password_hash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid');
  if (!r.rowCount || !ok) throw unauthorized('Invalid email or password');
  res.json(await issue(pool, r.rows[0].id, r.rows[0].is_platform_admin, crypto.randomUUID()));
}));

authRouter.post('/refresh', wrap(async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20) }).parse(req.body);
  const out = await tx(async c => {
    const r = await c.query('SELECT t.*, u.is_platform_admin FROM refresh_tokens t JOIN users u ON u.id=t.user_id WHERE token_hash=$1 FOR UPDATE OF t', [sha256(refreshToken)]);
    const t = r.rows[0];
    if (!t || new Date(t.expires_at) < new Date()) return null;
    if (t.revoked_at) { // reuse of a rotated token => assume theft, kill the whole family
      await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL', [t.family_id]);
      return 'reuse' as const;
    }
    const next = await issue(c, t.user_id, t.is_platform_admin, t.family_id);
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [t.id]);
    return next;
  });
  if (!out || out === 'reuse') { if (out === 'reuse') await pool.query("INSERT INTO audit_logs(action,request_id) VALUES('auth.refresh_reuse',$1)", [req.id]); throw unauthorized('Invalid refresh token'); }
  res.json(out);
}));

authRouter.post('/logout', authenticate, wrap(async (req, res) => {
  await pool.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.user!.id]);
  res.status(204).end();
}));

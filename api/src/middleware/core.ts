import type { Request, Response, NextFunction } from 'express';
import { v4 as uuid } from 'uuid';
import { ZodError } from 'zod';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import { verifyAccess } from '../lib/tokens.js';
import { pool } from '../db/pool.js';
import { logger } from '../lib/logger.js';

export type Role = 'owner' | 'project_manager' | 'member' | 'auditor';
declare global { namespace Express { interface Request { id: string; user?: { id: string; admin: boolean }; orgId?: string; role?: Role } } }

export const requestId = (req: Request, res: Response, next: NextFunction) => {
  req.id = (req.header('x-request-id') as string) || uuid(); res.setHeader('x-request-id', req.id); next();
};
export const authenticate = (req: Request, _res: Response, next: NextFunction) => {
  const h = req.header('authorization');
  if (!h?.startsWith('Bearer ')) return next(unauthorized());
  try { const c = verifyAccess(h.slice(7)); req.user = { id: c.sub, admin: c.admin }; next(); }
  catch { next(unauthorized('Invalid or expired token')); }
};
/** Tenant guard: org comes from the URL, membership is verified in the DB on every request. */
export const tenant = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const orgId = String(req.params.orgId);
    if (!/^[0-9a-f-]{36}$/i.test(orgId)) return next(forbidden());
    const r = await pool.query('SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2', [orgId, req.user!.id]);
    if (!r.rowCount) return next(forbidden('Not a member of this organization'));
    req.orgId = orgId; req.role = r.rows[0].role; next();
  } catch (e) { next(e); }
};
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) =>
  roles.includes(req.role!) ? next() : next(forbidden('Insufficient role'));
/** Auditors are strictly read-only. */
export const noAuditorWrites = (req: Request, _res: Response, next: NextFunction) =>
  req.role === 'auditor' && !['GET', 'HEAD'].includes(req.method) ? next(forbidden('Auditors are read-only')) : next();

export const errorHandler = (err: any, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) return res.status(400).json({ error: { code: 'validation_error', message: 'Invalid input', details: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })), requestId: req.id } });
  if (err instanceof AppError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId: req.id } });
  if (err?.code === '23505') return res.status(409).json({ error: { code: 'duplicate', message: 'Already exists', requestId: req.id } });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON', requestId: req.id } });
  logger.error({ err, requestId: req.id }, 'unhandled');
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong', requestId: req.id } });
};
export const wrap = (fn: (req: Request, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

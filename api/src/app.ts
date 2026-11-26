import express from 'express'; import helmet from 'helmet'; import cors from 'cors';
import { requestId, errorHandler } from './middleware/core.js';
import { authRouter } from './modules/auth.js';
import { orgRouter } from './modules/orgs.js';
import './modules/work.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet()); app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') ?? false }));
  app.use(express.json({ limit: '100kb' }));
  app.use(requestId);
  app.use((req, res, next) => { const s = Date.now(); res.on('finish', () => logger.info({ requestId: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - s }, 'req')); next(); });
  app.get('/healthz', (_q, r) => r.json({ status: 'ok' }));
  app.get('/readyz', async (_q, r) => { try { await pool.query('SELECT 1'); r.json({ status: 'ready' }); } catch { r.status(503).json({ status: 'db_unavailable' }); } });
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', orgRouter);
  app.use((_q, r) => r.status(404).json({ error: { code: 'not_found', message: 'Route not found' } }));
  app.use(errorHandler);
  return app;
}

import pg from 'pg';
import { config } from '../config.js';
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, statement_timeout: 10_000 });
export type Q = pg.Pool | pg.PoolClient;
/** Run fn in a transaction; rolls back on throw. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

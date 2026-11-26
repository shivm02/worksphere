import { pool, tx } from './db/pool.js';
import { logger } from './lib/logger.js';

const MAX_ATTEMPTS = 5;
type Ev = { id: number; org_id: string; event_type: string; payload: any; attempts: number };

async function handle(c: any, ev: Ev) {
  const p = ev.payload; const key = (suffix: string) => `outbox:${ev.id}:${suffix}`;
  const notify = (userId: string, message: string, suffix: string) =>
    // UNIQUE (user_id, dedupe_key) makes this idempotent: a retry of the same event cannot create a second notification
    c.query('INSERT INTO notifications(org_id,user_id,dedupe_key,message) VALUES($1,$2,$3,$4) ON CONFLICT (user_id,dedupe_key) DO NOTHING', [ev.org_id, userId, key(suffix), message]);
  if (ev.event_type === 'task.assigned' && p.userId !== p.actorId) await notify(p.userId, `You were assigned "${p.title}"`, 'assigned');
  if (ev.event_type === 'task.updated') {
    const ch = p.changes ?? {};
    if (ch.assigneeId?.to && ch.assigneeId.to !== p.actorId) await notify(ch.assigneeId.to, `You were assigned "${p.title}"`, 'assigned');
    if (ch.status) {
      if (p.assigneeId && p.assigneeId !== p.actorId) await notify(p.assigneeId, `"${p.title}" moved to ${ch.status.to}`, 'status');
      const rules = await c.query("SELECT action FROM workflow_rules WHERE org_id=$1 AND enabled AND trigger_status=$2", [ev.org_id, ch.status.to]);
      for (const [i, r] of rules.rows.entries()) if (r.action.type === 'notify') await notify(r.action.userId, `Rule: "${p.title}" reached ${ch.status.to}`, `rule${i}`);
    }
  }
  if (process.env.FAIL_EVENT_TYPE === ev.event_type) throw new Error('injected failure (incident drill)');
}

/** Claims due events with SKIP LOCKED so multiple workers never process the same row; everything for one event
 *  happens in one transaction, so a crash mid-way rolls back and the event simply stays pending. */
export async function runOnce(batch = 20): Promise<number> {
  const ids: number[] = await tx(async c => (await c.query("SELECT id FROM outbox WHERE status='pending' AND next_run_at<=now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED", [batch])).rows.map((r: any) => r.id));
  let done = 0;
  for (const id of ids) {
    const ok = await tx(async c => {
      const ev = (await c.query("SELECT * FROM outbox WHERE id=$1 AND status='pending' FOR UPDATE SKIP LOCKED", [id])).rows[0] as Ev | undefined;
      if (!ev) return false;
      await c.query('SAVEPOINT h');
      try { await handle(c, ev); await c.query("UPDATE outbox SET status='done' WHERE id=$1", [id]); return true; }
      catch (e: any) {
        await c.query('ROLLBACK TO SAVEPOINT h');
        const dead = ev.attempts + 1 >= MAX_ATTEMPTS;
        await c.query("UPDATE outbox SET attempts=attempts+1, last_error=$2, status=$3, next_run_at=now() + make_interval(secs => $4) WHERE id=$1", [id, String(e.message).slice(0, 500), dead ? 'dead' : 'pending', Math.min(2 ** (ev.attempts + 1), 300)]);
        logger.warn({ eventId: id, attempts: ev.attempts + 1, dead }, 'outbox event failed');
        return false;
      }
    });
    if (ok) done++;
  }
  return done;
}
/** Controlled recovery path for dead-lettered events. */
export const requeueDead = (id?: number) => pool.query("UPDATE outbox SET status='pending', attempts=0, next_run_at=now() WHERE status='dead' AND ($1::bigint IS NULL OR id=$1)", [id ?? null]);

export function startWorker(intervalMs = 1000) {
  let stopped = false; let busy = false;
  const t = setInterval(async () => { if (busy || stopped) return; busy = true; try { await runOnce(); } catch (e) { logger.error({ err: e }, 'worker loop'); } finally { busy = false; } }, intervalMs);
  return async () => { stopped = true; clearInterval(t); while (busy) await new Promise(r => setTimeout(r, 50)); };
}

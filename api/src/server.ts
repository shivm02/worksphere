import { buildApp } from './app.js'; import { config } from './config.js'; import { pool } from './db/pool.js';
import { migrate } from './db/migrate.js'; import { startWorker } from './worker.js'; import { logger } from './lib/logger.js';
await migrate();
const server = buildApp().listen(config.port, () => logger.info({ port: config.port }, 'api listening'));
const stopWorker = process.env.RUN_WORKER === 'false' ? async () => {} : startWorker();
const shutdown = async (sig: string) => { logger.info({ sig }, 'shutting down'); server.close(); await stopWorker(); await pool.end(); process.exit(0); };
process.on('SIGTERM', () => shutdown('SIGTERM')); process.on('SIGINT', () => shutdown('SIGINT'));

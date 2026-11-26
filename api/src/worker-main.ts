import { startWorker } from './worker.js'; import { pool } from './db/pool.js'; import { logger } from './lib/logger.js';
const stop = startWorker(); logger.info('worker started');
const down = async () => { await (await stop)(); await pool.end(); process.exit(0); };
process.on('SIGTERM', down); process.on('SIGINT', down);

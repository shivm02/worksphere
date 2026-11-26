import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], fileParallelism: false, testTimeout: 20000, env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/worksphere_test', JWT_SECRET: 'test-secret', NODE_ENV: 'test', LOG_LEVEL: 'silent' } } });

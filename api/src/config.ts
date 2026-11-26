const req = (k: string, d?: string) => { const v = process.env[k] ?? d; if (v === undefined) throw new Error(`Missing env ${k}`); return v; };
export const config = {
  databaseUrl: req('DATABASE_URL', 'postgres://postgres@localhost:5432/worksphere'),
  jwtSecret: req('JWT_SECRET', process.env.NODE_ENV === 'production' ? undefined : 'dev-only-secret-change-me'),
  accessTtl: '15m', refreshTtlDays: 14,
  port: Number(process.env.PORT ?? 4000),
};

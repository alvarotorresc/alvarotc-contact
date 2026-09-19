import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createSmtpMailer } from './mailer.js';
import { createRateLimiter } from './rate-limit.js';
import { log } from './log.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw ? Number(raw) : fallback;
  if (!Number.isFinite(n)) throw new Error(`Invalid number in env ${name}`);
  return n;
}

const port = numberEnv('PORT', 3002);
const rateWindowMs = numberEnv('RATE_WINDOW_MS', 3_600_000);

const app = createApp({
  mailer: createSmtpMailer({
    host: required('SMTP_HOST'),
    port: numberEnv('SMTP_PORT', 25),
    user: required('SMTP_USER'),
    pass: required('SMTP_PASS'),
  }),
  guard: createRateLimiter({
    limit: numberEnv('RATE_GUARD', 60),
    windowMs: rateWindowMs,
    now: Date.now,
  }),
  limiter: createRateLimiter({
    limit: numberEnv('RATE_LIMIT', 5),
    windowMs: rateWindowMs,
    now: Date.now,
  }),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'https://alvarotc.com,https://www.alvarotc.com')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  mail: { from: required('MAIL_FROM'), to: required('MAIL_TO') },
  ipSalt: required('IP_HASH_SALT'),
  minFillMs: numberEnv('MIN_FILL_MS', 3000),
  now: Date.now,
});

const server = serve({ fetch: app.fetch, port }, () => log('listening', { port }));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log('shutdown', { signal });
    server.close(() => process.exit(0));
  });
}

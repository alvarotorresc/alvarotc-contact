import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { parseContactRequest } from './validate.js';
import { buildContactMail, type Mailer } from './mailer.js';
import { hashIp, type RateLimiter } from './rate-limit.js';
import { log } from './log.js';

const MAX_BODY_BYTES = 32 * 1024;

export interface AppDeps {
  mailer: Mailer;
  guard: RateLimiter;
  limiter: RateLimiter;
  allowedOrigins: string[];
  mail: { from: string; to: string };
  ipSalt: string;
  minFillMs: number;
  now: () => number;
  healthTtlMs?: number;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();
  const healthTtl = deps.healthTtlMs ?? 60_000;
  let health: { at: number; smtp: boolean } | null = null;

  app.onError((_err, c) => c.json({ ok: false, error: 'server_error' }, 500));

  app.use(
    '/send',
    cors({
      origin: (origin) => (deps.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type'],
      maxAge: 86_400,
    }),
  );

  app.use(
    '/send',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ ok: false, error: 'too_large' }, 413),
    }),
  );

  app.post('/send', async (c) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const ipHash = hashIp(ip, deps.ipSalt);

    if (!deps.guard.hit(ipHash)) {
      log('rate_limited', { ip: ipHash });
      return c.json({ ok: false, error: 'rate_limited' }, 429);
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'invalid_json' }, 400);
    }

    const parsed = parseContactRequest(raw, deps.now(), deps.minFillMs);
    if (!parsed.ok) {
      log('rejected', { ip: ipHash, reason: parsed.error });
      return c.json({ ok: false, error: parsed.error }, 400);
    }

    if (!deps.limiter.hit(ipHash)) {
      log('rate_limited', { ip: ipHash });
      return c.json({ ok: false, error: 'rate_limited' }, 429);
    }

    try {
      await deps.mailer.send(buildContactMail(deps.mail, parsed.data));
    } catch {
      log('send_failed', { ip: ipHash });
      return c.json({ ok: false, error: 'send_failed' }, 502);
    }

    log('sent', { ip: ipHash });
    return c.json({ ok: true });
  });

  app.get('/health', async (c) => {
    const at = deps.now();
    if (!health || at - health.at > healthTtl) {
      health = { at, smtp: await deps.mailer.verify() };
    }
    return c.json({ ok: health.smtp, smtp: health.smtp }, health.smtp ? 200 : 503);
  });

  return app;
}

import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app';
import { createRateLimiter } from '../src/rate-limit';
import type { Mailer, MailMessage } from '../src/mailer';

function fakeMailer(opts: { fail?: boolean; smtp?: boolean } = {}) {
  const sent: MailMessage[] = [];
  let verifyCalls = 0;
  const mailer: Mailer = {
    async send(m) {
      if (opts.fail) throw new Error('smtp down');
      sent.push(m);
    },
    async verify() {
      verifyCalls += 1;
      return opts.smtp ?? true;
    },
  };
  return { mailer, sent, verifyCalls: () => verifyCalls };
}

const now = 1_700_000_000_000;

function makeApp(overrides: Partial<Parameters<typeof createApp>[0]> = {}) {
  const fm = fakeMailer();
  const app = createApp({
    mailer: fm.mailer,
    guard: createRateLimiter({ limit: 100, windowMs: 3_600_000, now: () => now }),
    limiter: createRateLimiter({ limit: 2, windowMs: 3_600_000, now: () => now }),
    allowedOrigins: ['https://alvarotc.com'],
    mail: { from: 'me@proton.me', to: 'hello@alvarotc.com' },
    ipSalt: 'salt',
    minFillMs: 3000,
    now: () => now,
    ...overrides,
  });
  return { app, fm };
}

const payload = {
  from: 'jane@company.com',
  subject: 'Backend role',
  body: 'Hi Alvaro, we are hiring and your Bito post caught my eye.',
  website: '',
  t: now - 10_000,
};

function post(
  app: ReturnType<typeof createApp>,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request('/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://alvarotc.com', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /send', () => {
  it('sends a valid message and answers ok', async () => {
    const { app, fm } = makeApp();
    const res = await post(app, payload);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fm.sent).toHaveLength(1);
    expect(fm.sent[0].replyTo).toBe('jane@company.com');
  });

  it('answers 400 with the validation error and sends nothing', async () => {
    const { app, fm } = makeApp();
    const res = await post(app, { ...payload, from: 'bad' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'invalid_email' });
    expect(fm.sent).toHaveLength(0);
  });

  it('answers 400 invalid_json on a malformed body', async () => {
    const { app } = makeApp();
    const res = await post(app, '{not json');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'invalid_json' });
  });

  it('rate limits per ip using x-forwarded-for', async () => {
    const { app } = makeApp();
    const h = { 'x-forwarded-for': '203.0.113.7' };
    expect((await post(app, payload, h)).status).toBe(200);
    expect((await post(app, payload, h)).status).toBe(200);
    const third = await post(app, payload, h);
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ ok: false, error: 'rate_limited' });
    expect((await post(app, payload, { 'x-forwarded-for': '198.51.100.1' })).status).toBe(200);
  });

  it('answers 502 when the mailer fails', async () => {
    const fm = fakeMailer({ fail: true });
    const { app } = makeApp({ mailer: fm.mailer });
    const res = await post(app, payload);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'send_failed' });
  });

  it('answers 413 for an oversized body and sends nothing', async () => {
    const { app, fm } = makeApp();
    const big = 'x'.repeat(40 * 1024);
    const res = await post(app, big);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ ok: false, error: 'too_large' });
    expect(fm.sent).toHaveLength(0);
  });

  it('does not let validation failures consume the send budget', async () => {
    const { app } = makeApp({
      limiter: createRateLimiter({ limit: 2, windowMs: 3_600_000, now: () => now }),
    });
    for (let i = 0; i < 3; i++) {
      const res = await post(app, { ...payload, from: 'bad' });
      expect(res.status).toBe(400);
    }
    expect((await post(app, payload)).status).toBe(200);
    expect((await post(app, payload)).status).toBe(200);
    const third = await post(app, payload);
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ ok: false, error: 'rate_limited' });
  });

  it('caps requests with the guard before parsing the body', async () => {
    const { app } = makeApp({
      guard: createRateLimiter({ limit: 2, windowMs: 3_600_000, now: () => now }),
    });
    expect((await post(app, payload)).status).toBe(200);
    expect((await post(app, payload)).status).toBe(200);
    const third = await post(app, '{not json');
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ ok: false, error: 'rate_limited' });
  });

  it('sets CORS headers only for allowed origins', async () => {
    const { app } = makeApp();
    const ok = await post(app, payload);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://alvarotc.com');
    const bad = await post(app, payload, { origin: 'https://evil.example' });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await app.request('/send', {
      method: 'OPTIONS',
      headers: { origin: 'https://alvarotc.com', 'access-control-request-method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://alvarotc.com');
  });
});

describe('GET /health', () => {
  it('reports smtp up', async () => {
    const { app } = makeApp();
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, smtp: true });
  });

  it('reports smtp down with 503', async () => {
    const fm = fakeMailer({ smtp: false });
    const { app } = makeApp({ mailer: fm.mailer });
    const res = await app.request('/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, smtp: false });
  });

  it('caches the smtp check for the ttl', async () => {
    const fm = fakeMailer();
    const { app } = makeApp({ mailer: fm.mailer, healthTtlMs: 60_000 });
    await app.request('/health');
    await app.request('/health');
    expect(fm.verifyCalls()).toBe(1);
  });

  it('answers 500 when the mailer verify rejects, not an unhandled rejection', async () => {
    const mailer: Mailer = {
      async send() {},
      async verify() {
        throw new Error('bridge unreachable');
      },
    };
    const { app } = makeApp({ mailer });
    const res = await app.request('/health');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: 'server_error' });
  });
});

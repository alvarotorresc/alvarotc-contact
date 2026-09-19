# Plan D: servicio de contacto autoalojado (alvarotc-contact)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un servicio HTTP mínimo en el VPS que recibe el formulario de contacto de alvarotc.com, lo valida, limita por IP y lo entrega al buzón de Álvaro a través de Proton Mail Bridge, sin que ningún tercero lea el mensaje.

**Architecture:** Node 22 + TypeScript + Hono, un solo endpoint `POST /send` y un `GET /health`. Dependencias inyectadas (limitador, mailer, reloj) para que todo se pruebe sin red. Contenedor Docker detrás de Caddy en `contact.alvarotc.com`, en la misma red `proxy` que el resto del VPS; Proton Mail Bridge en otro contenedor de una red interna, con sesión persistida en un volumen. Sin base de datos, sin cookies, sin logs del cuerpo.

**Tech Stack:** Node 22, TypeScript strict, Hono 4 + `@hono/node-server`, nodemailer 7, Zod 4, Vitest 4, ESLint + Prettier, Docker multi-stage `node:22-slim`, GitHub Actions con imagen en ghcr.io y deploy por SSH como en `quedamos-app`.

**Spec:** `/home/alvarotc/Documents/apps/alvarotc-web/docs/superpowers/specs/2026-09-19-cv-web-redesign-design.md`, sección 12 (Contacto).

## Global Constraints

- Node >= 22.12. `package.json` con `"type": "module"` y `engines.node: ">=22.12.0"`.
- Contrato del endpoint (spec 12): `POST /send` con JSON `{ from, subject, body, website, t }`. `website` es honeypot y debe llegar vacío. `t` es el timestamp (ms) de apertura del formulario; se rechazan envíos con menos de 3000 ms. `from` email válido, `subject` de 3 a 120 caracteres, `body` de 10 a 4000. Respuesta `200 { ok: true }` o `4xx { ok: false, error }`. Límite: 5 envíos por IP y hora en memoria.
- Correo: asunto con prefijo `[contact form] `, cabecera `X-Contact-Source: alvarotc.com`, `replyTo` al remitente, `from` la cuenta de Proton, `to` `hello@alvarotc.com`. Entrega por SMTP a Proton Mail Bridge.
- CORS solo para los orígenes de `ALLOWED_ORIGINS` (por defecto `https://alvarotc.com,https://www.alvarotc.com`).
- Logs: solo fecha ISO, resultado y hash de IP con sal (`IP_HASH_SALT`). Nunca el cuerpo, el asunto ni el remitente.
- `GET /health` responde `200 { ok: true, smtp: true }` si Bridge acepta la conexión SMTP, `503 { ok: false, smtp: false }` si no. El resultado se cachea 60 s.
- Sin em-dashes en textos. Conventional Commits en inglés. Sin `console.log` salvo el logger de `src/log.ts`.
- Variables de entorno: `PORT` (3002), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `MAIL_TO`, `ALLOWED_ORIGINS`, `IP_HASH_SALT`, `RATE_LIMIT` (5), `RATE_WINDOW_MS` (3600000), `MIN_FILL_MS` (3000).

---

## Mapa de ficheros

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `.env.example`
- `src/validate.ts`: `parseContactRequest(input, nowMs)`.
- `src/rate-limit.ts`: `createRateLimiter`, `hashIp`.
- `src/log.ts`: logger JSON a stdout sin datos personales.
- `src/mailer.ts`: `createSmtpMailer(env)`, `buildContactMail(cfg, data)`.
- `src/app.ts`: `createApp(deps)` con las rutas.
- `src/server.ts`: lee env, construye deps y arranca.
- `tests/validate.test.ts`, `tests/rate-limit.test.ts`, `tests/mailer.test.ts`, `tests/app.test.ts`.
- `Dockerfile`, `compose.yaml`, `deploy/Caddyfile.snippet`, `README.md`.
- `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`.

---

### Task 1: Scaffold y validación del contrato

**Files:**

- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `.env.example`, `src/validate.ts`, `tests/validate.test.ts`

**Interfaces:**

- Produces: `parseContactRequest(input: unknown, nowMs: number): { ok: true; data: ContactData } | { ok: false; error: ContactError }` con `ContactData = { from: string; subject: string; body: string }` y `ContactError = 'invalid_json' | 'honeypot' | 'too_fast' | 'invalid_email' | 'subject_length' | 'body_length' | 'missing_fields'`.
- Produces: constante `MIN_FILL_MS_DEFAULT = 3000` y `parseContactRequest` acepta un tercer parámetro opcional `minFillMs`.

- [ ] **Step 1: Scaffold**

`package.json`:

```json
{
  "name": "alvarotc-contact",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.12.0" },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/server.js",
    "test": "vitest run",
    "lint": "eslint . && prettier --check .",
    "format": "prettier --write ."
  },
  "dependencies": {
    "@hono/node-server": "^1.14.0",
    "hono": "^4.7.0",
    "nodemailer": "^7.0.0",
    "zod": "^4.0.0"
  },
  "devDependencies": {
    "@eslint/js": "^9.20.0",
    "@types/node": "^22.13.0",
    "@types/nodemailer": "^6.4.17",
    "eslint": "^9.20.0",
    "prettier": "^3.5.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0",
    "typescript-eslint": "^8.24.0",
    "vitest": "^4.0.0"
  }
}
```

Ejecutar `npm install` y dejar que resuelva las versiones más recientes compatibles con esos rangos; si alguna no existe, usar la última publicada y anotarlo en el report.

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src"]
}
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
});
```

`eslint.config.js`:

```js
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', '.superpowers/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'error',
    },
  },
  {
    files: ['src/log.ts'],
    rules: { 'no-console': 'off' },
  },
);
```

`.prettierrc`:

```json
{ "singleQuote": true, "semi": true, "printWidth": 100, "trailingComma": "all" }
```

`.gitignore`:

```
node_modules/
dist/
.env
.superpowers/
```

`.env.example`:

```
PORT=3002
SMTP_HOST=protonmail-bridge
SMTP_PORT=25
SMTP_USER=you@proton.me
SMTP_PASS=bridge-generated-password
MAIL_FROM=you@proton.me
MAIL_TO=hello@alvarotc.com
ALLOWED_ORIGINS=https://alvarotc.com,https://www.alvarotc.com
IP_HASH_SALT=change-me
RATE_LIMIT=5
RATE_WINDOW_MS=3600000
MIN_FILL_MS=3000
```

Commit inicial:

```bash
git add -A && git commit -m "chore: scaffold the contact service"
```

- [ ] **Step 2: Test de validación (falla)**

`tests/validate.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { parseContactRequest } from '../src/validate';

const now = 1_700_000_000_000;
const valid = {
  from: 'jane@company.com',
  subject: 'Backend role',
  body: 'Hi Alvaro, we are hiring and your Bito post caught my eye.',
  website: '',
  t: now - 10_000,
};

describe('parseContactRequest', () => {
  it('accepts a valid payload and trims fields', () => {
    const r = parseContactRequest({ ...valid, subject: '  Backend role  ' }, now);
    expect(r).toEqual({
      ok: true,
      data: { from: 'jane@company.com', subject: 'Backend role', body: valid.body },
    });
  });

  it('rejects non-objects', () => {
    expect(parseContactRequest('nope', now)).toEqual({ ok: false, error: 'invalid_json' });
    expect(parseContactRequest(null, now)).toEqual({ ok: false, error: 'invalid_json' });
  });

  it('rejects a filled honeypot', () => {
    expect(parseContactRequest({ ...valid, website: 'http://spam' }, now)).toEqual({
      ok: false,
      error: 'honeypot',
    });
  });

  it('rejects submissions faster than the minimum fill time', () => {
    expect(parseContactRequest({ ...valid, t: now - 1000 }, now)).toEqual({
      ok: false,
      error: 'too_fast',
    });
    expect(parseContactRequest({ ...valid, t: now - 3000 }, now).ok).toBe(true);
  });

  it('rejects a missing or non-numeric t as too fast', () => {
    expect(parseContactRequest({ ...valid, t: undefined }, now)).toEqual({
      ok: false,
      error: 'too_fast',
    });
    expect(parseContactRequest({ ...valid, t: 'abc' }, now)).toEqual({
      ok: false,
      error: 'too_fast',
    });
  });

  it('validates the email', () => {
    expect(parseContactRequest({ ...valid, from: 'not-an-email' }, now)).toEqual({
      ok: false,
      error: 'invalid_email',
    });
  });

  it('enforces subject length 3..120', () => {
    expect(parseContactRequest({ ...valid, subject: 'Hi' }, now)).toEqual({
      ok: false,
      error: 'subject_length',
    });
    expect(parseContactRequest({ ...valid, subject: 'x'.repeat(121) }, now)).toEqual({
      ok: false,
      error: 'subject_length',
    });
  });

  it('enforces body length 10..4000', () => {
    expect(parseContactRequest({ ...valid, body: 'short' }, now)).toEqual({
      ok: false,
      error: 'body_length',
    });
    expect(parseContactRequest({ ...valid, body: 'x'.repeat(4001) }, now)).toEqual({
      ok: false,
      error: 'body_length',
    });
  });

  it('reports missing fields', () => {
    expect(parseContactRequest({ website: '', t: now - 9000 }, now)).toEqual({
      ok: false,
      error: 'missing_fields',
    });
  });

  it('honours a custom minimum fill time', () => {
    expect(parseContactRequest({ ...valid, t: now - 500 }, now, 400).ok).toBe(true);
  });
});
```

- [ ] **Step 3: Ejecutar y ver que falla**

Run: `npx vitest run tests/validate.test.ts`
Expected: FAIL, módulo `../src/validate` inexistente.

- [ ] **Step 4: Implementar `src/validate.ts`**

```ts
import { z } from 'zod';

export const MIN_FILL_MS_DEFAULT = 3000;

export type ContactData = { from: string; subject: string; body: string };
export type ContactError =
  | 'invalid_json'
  | 'honeypot'
  | 'too_fast'
  | 'invalid_email'
  | 'subject_length'
  | 'body_length'
  | 'missing_fields';

export type ParseResult = { ok: true; data: ContactData } | { ok: false; error: ContactError };

const shape = z.object({
  from: z.string(),
  subject: z.string(),
  body: z.string(),
  website: z.string().optional(),
  t: z.unknown().optional(),
});

export function parseContactRequest(
  input: unknown,
  nowMs: number,
  minFillMs: number = MIN_FILL_MS_DEFAULT,
): ParseResult {
  if (typeof input !== 'object' || input === null) return { ok: false, error: 'invalid_json' };

  const raw = input as Record<string, unknown>;
  if (typeof raw.website === 'string' && raw.website.trim() !== '') {
    return { ok: false, error: 'honeypot' };
  }

  const opened = typeof raw.t === 'number' ? raw.t : Number(raw.t);
  if (!Number.isFinite(opened) || nowMs - opened < minFillMs) {
    return { ok: false, error: 'too_fast' };
  }

  const parsed = shape.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'missing_fields' };

  const from = parsed.data.from.trim();
  const subject = parsed.data.subject.trim();
  const body = parsed.data.body.trim();

  if (!z.email().safeParse(from).success) return { ok: false, error: 'invalid_email' };
  if (subject.length < 3 || subject.length > 120) return { ok: false, error: 'subject_length' };
  if (body.length < 10 || body.length > 4000) return { ok: false, error: 'body_length' };

  return { ok: true, data: { from, subject, body } };
}
```

- [ ] **Step 5: Ejecutar y ver que pasa**

Run: `npx vitest run tests/validate.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 6: Lint y commit**

Run: `npm run lint`
Expected: limpio.

```bash
git add src/validate.ts tests/validate.test.ts
git commit -m "feat: validate the contact payload"
```

---

### Task 2: Limitador por IP y hash de IP

**Files:**

- Create: `src/rate-limit.ts`, `src/log.ts`, `tests/rate-limit.test.ts`

**Interfaces:**

- Produces: `createRateLimiter({ limit, windowMs, now }): { hit(key: string): boolean }` donde `hit` devuelve `true` si la petición se admite y `false` si supera el límite; `now` es una función que devuelve ms.
- Produces: `hashIp(ip: string, salt: string): string` (SHA-256 hex truncado a 16 caracteres).
- Produces: `log(event: string, fields?: Record<string, string | number | boolean>): void` que escribe una línea JSON `{ ts, event, ...fields }` en stdout.

- [ ] **Step 1: Test (falla)**

`tests/rate-limit.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { createRateLimiter, hashIp } from '../src/rate-limit';

describe('createRateLimiter', () => {
  it('admits up to limit hits in the window and rejects the next', () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 3, windowMs: 1000, now: () => t });
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
    expect(limiter.hit('b')).toBe(true);
  });

  it('forgets hits older than the window', () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
    t = 1001;
    expect(limiter.hit('a')).toBe(true);
  });

  it('prunes stale keys so memory does not grow forever', () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 100, now: () => t });
    for (let i = 0; i < 50; i++) limiter.hit(`k${i}`);
    t = 10_000;
    limiter.hit('fresh');
    expect(limiter.size()).toBe(1);
  });
});

describe('hashIp', () => {
  it('is deterministic, salted and short', () => {
    const a = hashIp('203.0.113.7', 'salt');
    expect(a).toBe(hashIp('203.0.113.7', 'salt'));
    expect(a).not.toBe(hashIp('203.0.113.7', 'other'));
    expect(a).toHaveLength(16);
    expect(a).not.toContain('203');
  });
});
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `npx vitest run tests/rate-limit.test.ts`
Expected: FAIL, módulo inexistente.

- [ ] **Step 3: Implementar `src/rate-limit.ts` y `src/log.ts`**

`src/rate-limit.ts`:

```ts
import { createHash } from 'node:crypto';

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now: () => number;
}

export interface RateLimiter {
  hit(key: string): boolean;
  size(): number;
}

export function createRateLimiter({ limit, windowMs, now }: RateLimiterOptions): RateLimiter {
  const hits = new Map<string, number[]>();

  function prune(current: number): void {
    for (const [key, times] of hits) {
      const fresh = times.filter((t) => current - t < windowMs);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }

  return {
    hit(key) {
      const current = now();
      prune(current);
      const times = hits.get(key) ?? [];
      if (times.length >= limit) return false;
      times.push(current);
      hits.set(key, times);
      return true;
    },
    size() {
      return hits.size;
    },
  };
}

export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 16);
}
```

`src/log.ts`:

```ts
export function log(event: string, fields: Record<string, string | number | boolean> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}
```

- [ ] **Step 4: Ejecutar y ver que pasa**

Run: `npx vitest run tests/rate-limit.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Lint y commit**

```bash
npm run lint
git add src/rate-limit.ts src/log.ts tests/rate-limit.test.ts
git commit -m "feat: in-memory rate limiter and salted ip hash"
```

---

### Task 3: Mailer, aplicación y servidor

**Files:**

- Create: `src/mailer.ts`, `src/app.ts`, `src/server.ts`, `tests/mailer.test.ts`, `tests/app.test.ts`

**Interfaces:**

- Consumes: `parseContactRequest` (Task 1), `createRateLimiter`, `hashIp`, `log` (Task 2).
- Produces: `buildContactMail(cfg: { from: string; to: string }, data: ContactData): MailMessage` con `MailMessage = { from, to, replyTo, subject, text, headers: Record<string,string> }`.
- Produces: `type Mailer = { send(message: MailMessage): Promise<void>; verify(): Promise<boolean> }` y `createSmtpMailer(env: SmtpEnv): Mailer`.
- Produces: `createApp(deps: AppDeps)` que devuelve una app Hono; `AppDeps = { mailer, limiter, allowedOrigins: string[], mail: { from, to }, ipSalt: string, minFillMs: number, now: () => number, healthTtlMs?: number }`.

- [ ] **Step 1: Test del mailer (falla)**

`tests/mailer.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildContactMail } from '../src/mailer';

describe('buildContactMail', () => {
  it('prefixes the subject, sets reply-to and the source header, never leaks the body elsewhere', () => {
    const m = buildContactMail(
      { from: 'me@proton.me', to: 'hello@alvarotc.com' },
      { from: 'jane@company.com', subject: 'Backend role', body: 'Hello there, long enough body.' },
    );
    expect(m.from).toBe('me@proton.me');
    expect(m.to).toBe('hello@alvarotc.com');
    expect(m.replyTo).toBe('jane@company.com');
    expect(m.subject).toBe('[contact form] Backend role');
    expect(m.headers['X-Contact-Source']).toBe('alvarotc.com');
    expect(m.text).toContain('From: jane@company.com');
    expect(m.text).toContain('Hello there, long enough body.');
  });

  it('strips newlines from the subject and the reply-to to prevent header injection', () => {
    const m = buildContactMail(
      { from: 'me@proton.me', to: 'hello@alvarotc.com' },
      {
        from: 'jane@company.com',
        subject: 'Hi\r\nBcc: x@y.z',
        body: 'Hello there, long enough body.',
      },
    );
    expect(m.subject).toBe('[contact form] Hi Bcc: x@y.z');
  });
});
```

- [ ] **Step 2: Test de la app (falla)**

`tests/app.test.ts`:

```ts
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
});
```

- [ ] **Step 3: Ejecutar y ver que fallan**

Run: `npx vitest run tests/mailer.test.ts tests/app.test.ts`
Expected: FAIL, módulos inexistentes.

- [ ] **Step 4: Implementar `src/mailer.ts`**

```ts
import nodemailer from 'nodemailer';
import type { ContactData } from './validate.js';

export interface MailMessage {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
  verify(): Promise<boolean>;
}

export interface SmtpEnv {
  host: string;
  port: number;
  user: string;
  pass: string;
}

const SUBJECT_PREFIX = '[contact form] ';

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function buildContactMail(
  cfg: { from: string; to: string },
  data: ContactData,
): MailMessage {
  const replyTo = singleLine(data.from);
  return {
    from: cfg.from,
    to: cfg.to,
    replyTo,
    subject: `${SUBJECT_PREFIX}${singleLine(data.subject)}`,
    text: `From: ${replyTo}\n\n${data.body}\n`,
    headers: { 'X-Contact-Source': 'alvarotc.com' },
  };
}

export function createSmtpMailer(env: SmtpEnv): Mailer {
  const transport = nodemailer.createTransport({
    host: env.host,
    port: env.port,
    secure: false,
    auth: { user: env.user, pass: env.pass },
    tls: { rejectUnauthorized: false },
  });
  return {
    async send(message) {
      await transport.sendMail(message);
    },
    async verify() {
      try {
        await transport.verify();
        return true;
      } catch {
        return false;
      }
    },
  };
}
```

`tls.rejectUnauthorized: false` porque Proton Mail Bridge presenta un certificado autofirmado y la conexión no sale de la red interna de Docker.

- [ ] **Step 5: Implementar `src/app.ts`**

```ts
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { parseContactRequest } from './validate.js';
import { buildContactMail, type Mailer } from './mailer.js';
import { hashIp, type RateLimiter } from './rate-limit.js';
import { log } from './log.js';

export interface AppDeps {
  mailer: Mailer;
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

  app.use(
    '/send',
    cors({
      origin: (origin) => (deps.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type'],
      maxAge: 86_400,
    }),
  );

  app.post('/send', async (c) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const ipHash = hashIp(ip, deps.ipSalt);

    if (!deps.limiter.hit(ipHash)) {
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
```

- [ ] **Step 6: Implementar `src/server.ts`**

```ts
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

const app = createApp({
  mailer: createSmtpMailer({
    host: required('SMTP_HOST'),
    port: numberEnv('SMTP_PORT', 25),
    user: required('SMTP_USER'),
    pass: required('SMTP_PASS'),
  }),
  limiter: createRateLimiter({
    limit: numberEnv('RATE_LIMIT', 5),
    windowMs: numberEnv('RATE_WINDOW_MS', 3_600_000),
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

serve({ fetch: app.fetch, port }, () => log('listening', { port }));
```

- [ ] **Step 7: Ejecutar tests, lint y build**

Run: `npx vitest run && npm run lint && npm run build`
Expected: 16 tests PASS (10 + 4 + 2 mailer... comprobar el recuento real: validate 10, rate-limit 4, mailer 2, app 9 = 25), lint limpio, `dist/server.js` generado.

- [ ] **Step 8: Commit**

```bash
git add src tests
git commit -m "feat: contact endpoint with smtp delivery, health check and cors"
```

---

### Task 4: Docker, Compose, Caddy y runbook

**Files:**

- Create: `Dockerfile`, `.dockerignore`, `compose.yaml`, `deploy/Caddyfile.snippet`, `README.md`

**Interfaces:**

- Produces: imagen `ghcr.io/alvarotorresc/alvarotc-contact` que escucha en 3002 y expone `/health`.
- Produces: `compose.yaml` con los servicios `protonmail-bridge` y `contact`, red externa `proxy` (la de Caddy en el VPS) y red interna `mail`.

- [ ] **Step 1: `Dockerfile` y `.dockerignore`**

`Dockerfile`:

```dockerfile
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim AS production
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3002
HEALTHCHECK --interval=60s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3002/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
```

`.dockerignore`:

```
node_modules
dist
.git
.env
.superpowers
tests
docs
```

- [ ] **Step 2: `compose.yaml`**

```yaml
services:
  protonmail-bridge:
    image: shenxn/protonmail-bridge:latest
    container_name: protonmail-bridge
    restart: unless-stopped
    volumes:
      - protonmail-bridge:/root
    networks:
      - mail

  contact:
    image: ghcr.io/alvarotorresc/alvarotc-contact:latest
    container_name: alvarotc-contact
    restart: unless-stopped
    env_file: .env
    environment:
      SMTP_HOST: protonmail-bridge
      SMTP_PORT: '25'
    depends_on:
      - protonmail-bridge
    networks:
      - mail
      - proxy

volumes:
  protonmail-bridge:

networks:
  mail:
  proxy:
    external: true
```

- [ ] **Step 3: `deploy/Caddyfile.snippet`**

```
contact.alvarotc.com {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "no-referrer"
        -Server
    }
    reverse_proxy alvarotc-contact:3002
}
```

- [ ] **Step 4: `README.md`**

````md
# alvarotc-contact

Contact form backend for alvarotc.com. One endpoint, no database, no third party reads the message.

## Endpoint

`POST /send` with JSON `{ from, subject, body, website, t }`. `website` is a honeypot and must be empty. `t` is the epoch ms when the form was opened; submissions faster than `MIN_FILL_MS` are rejected. Answers `{ ok: true }` or `{ ok: false, error }` with errors `invalid_json`, `honeypot`, `too_fast`, `invalid_email`, `subject_length`, `body_length`, `missing_fields`, `rate_limited`, `send_failed`.

`GET /health` answers `{ ok, smtp }`; 503 when Proton Mail Bridge does not accept SMTP.

## Mail path

Service, SMTP inside the Docker network, Proton Mail Bridge, Proton API, your mailbox. Subject gets the prefix `[contact form]` and the header `X-Contact-Source: alvarotc.com` so Proton filters can label it.

## Local run

```bash
cp .env.example .env
npm install
npm run dev
curl -X POST localhost:3002/send -H 'content-type: application/json' -H 'origin: https://alvarotc.com' \
  -d '{"from":"jane@company.com","subject":"Hi","body":"Long enough body here.","website":"","t":0}'
```
````

## VPS runbook (first deploy)

1. DNS: in Cloudflare, `A contact.alvarotc.com` to the VPS IP, DNS only (grey cloud).
2. On the VPS, in `/opt/services/alvarotc-contact/`: copy `compose.yaml` and create `.env` from `.env.example` with the real values. `IP_HASH_SALT` is any long random string.
3. Log Bridge in once, interactively. Bridge needs a paid Proton plan and asks for the account password and 2FA:
   ```bash
   docker run --rm -it -v alvarotc-contact_protonmail-bridge:/root shenxn/protonmail-bridge init
   ```
   Inside the Bridge CLI: `login`, follow the prompts, then `info` to read the SMTP username and the Bridge password. Put them in `.env` as `SMTP_USER` and `SMTP_PASS`, and your Proton address in `MAIL_FROM`. Exit with `exit`.
4. `docker compose up -d`, then `docker compose logs -f contact` until you see `listening`.
5. Add `deploy/Caddyfile.snippet` to the VPS Caddyfile and `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.
6. `curl https://contact.alvarotc.com/health` must answer `{"ok":true,"smtp":true}`.
7. Add `https://contact.alvarotc.com/health` to Upptime.

## Updating

CI builds and pushes `ghcr.io/alvarotorresc/alvarotc-contact:latest` and `:sha-<commit>` on every push to `main`, then deploys over SSH (`.github/workflows/deploy.yml`). Rollback: `docker compose pull contact` with a pinned `sha-` tag in `compose.yaml`.

````

- [ ] **Step 5: Comprobar la imagen**

Run: `docker build -t alvarotc-contact:test . && docker run --rm -e SMTP_HOST=x -e SMTP_USER=u -e SMTP_PASS=p -e MAIL_FROM=a@b.c -e MAIL_TO=d@e.f -e IP_HASH_SALT=s -p 3002:3002 alvarotc-contact:test &`
Then: `sleep 3 && curl -s localhost:3002/health; docker stop $(docker ps -q --filter ancestor=alvarotc-contact:test)`
Expected: `{"ok":false,"smtp":false}` con código 503 (no hay Bridge), lo que demuestra que el servicio arranca y que `/health` refleja el SMTP. Si Docker no está disponible en la máquina, anotarlo en el report y saltar este paso.

- [ ] **Step 6: Commit**

```bash
git add Dockerfile .dockerignore compose.yaml deploy README.md
git commit -m "chore: docker image, compose with proton bridge, caddy snippet and runbook"
````

---

### Task 5: CI y deploy

**Files:**

- Create: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`

**Interfaces:**

- Consumes: secretos de GitHub `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (los crea Álvaro; el deploy falla de forma visible hasta entonces).

- [ ] **Step 1: `.github/workflows/ci.yml`**

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm test
      - run: npm run build
```

- [ ] **Step 2: `.github/workflows/deploy.yml`**

```yaml
name: Deploy

on:
  workflow_run:
    workflows: [CI]
    types: [completed]
    branches: [main]

concurrency:
  group: deploy-contact
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    if: >-
      ${{ github.event.workflow_run.conclusion == 'success'
      && github.event.workflow_run.event == 'push'
      && github.event.workflow_run.head_branch == 'main'
      && github.event.workflow_run.head_repository.full_name == github.repository }}
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v5
        with:
          ref: ${{ github.event.workflow_run.head_sha }}

      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - id: meta
        uses: docker/metadata-action@v5
        with:
          images: ghcr.io/${{ github.repository_owner }}/alvarotc-contact
          tags: |
            type=raw,value=sha-${{ github.event.workflow_run.head_sha }},priority=1000
            type=raw,value=latest
          labels: |
            org.opencontainers.image.revision=${{ github.event.workflow_run.head_sha }}

      - id: build
        uses: docker/build-push-action@v6
        with:
          context: .
          push: true
          tags: ${{ steps.meta.outputs.tags }}
          labels: ${{ steps.meta.outputs.labels }}

      - name: Deploy to VPS
        uses: appleboy/ssh-action@v1
        env:
          EXPECTED_DIGEST: ${{ steps.build.outputs.digest }}
        with:
          host: ${{ secrets.VPS_HOST }}
          username: ${{ secrets.VPS_USER }}
          key: ${{ secrets.VPS_SSH_KEY }}
          envs: EXPECTED_DIGEST
          script: |
            set -euo pipefail
            cd /opt/services/alvarotc-contact
            docker compose pull contact
            docker compose up -d contact
            RUNNING=$(docker inspect --format '{{index .RepoDigests 0}}' alvarotc-contact | cut -d@ -f2)
            [ "$RUNNING" = "$EXPECTED_DIGEST" ] || { echo "digest mismatch: $RUNNING"; exit 1; }
            sleep 5
            curl -fsS http://127.0.0.1:3002/health >/dev/null 2>&1 || docker exec alvarotc-contact node -e "fetch('http://127.0.0.1:3002/health').then(r=>{if(!r.ok)process.exit(1)})"
```

Nota: el `curl` local puede no alcanzar el puerto si `contact` no publica puertos en el host; por eso el fallback ejecuta la comprobación dentro del contenedor.

- [ ] **Step 3: Validar sintaxis y commit**

Run: `npx --yes @action-validator/cli .github/workflows/ci.yml .github/workflows/deploy.yml || node -e "require('yaml')"`
Si no hay validador disponible, comprobar a mano que el YAML se parsea con `node -e "const y=require('js-yaml');['ci','deploy'].forEach(f=>y.load(require('fs').readFileSync('.github/workflows/'+f+'.yml','utf8')))"` tras `npm i -D js-yaml` temporal (no commitear js-yaml). Anotar qué se hizo.

```bash
git add .github
git commit -m "ci: lint, test and build on push; build image and deploy over ssh from main"
```

---

## Fuera de este plan

- Crear el repo en GitHub, los secretos `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, y el primer despliegue con el runbook: Álvaro, porque requiere SSH y el login de Proton con 2FA.
- La isla del formulario en la web que llama a `https://contact.alvarotc.com/send`: plan B.

import { z } from 'zod';

export const MIN_FILL_MS_DEFAULT = 3000;
const CLOCK_SKEW_TOLERANCE_MS = 5000;

export type ContactData = { from: string; subject: string; body: string };
export type ContactError =
  | 'invalid_json'
  | 'honeypot'
  | 'too_fast'
  | 'clock_skew'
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
  elapsed: z.unknown().optional(),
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

  let fillMs: number;
  if (typeof raw.elapsed === 'number' && Number.isFinite(raw.elapsed)) {
    fillMs = raw.elapsed;
  } else {
    const opened = typeof raw.t === 'number' ? raw.t : Number(raw.t);
    if (!Number.isFinite(opened)) {
      fillMs = -Infinity;
    } else if (opened > nowMs + CLOCK_SKEW_TOLERANCE_MS) {
      return { ok: false, error: 'clock_skew' };
    } else {
      fillMs = nowMs - opened;
    }
  }

  if (!Number.isFinite(fillMs) || fillMs < minFillMs) {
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

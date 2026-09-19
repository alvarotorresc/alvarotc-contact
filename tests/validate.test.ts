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

  it('accepts elapsed as the fill time when present, ignoring t', () => {
    expect(parseContactRequest({ ...valid, t: undefined, elapsed: 5000 }, now).ok).toBe(true);
  });

  it('rejects elapsed below the minimum fill time as too_fast', () => {
    expect(parseContactRequest({ ...valid, t: undefined, elapsed: 500 }, now)).toEqual({
      ok: false,
      error: 'too_fast',
    });
  });

  it('rejects a t far in the future as clock_skew', () => {
    expect(parseContactRequest({ ...valid, t: now + 60_000 }, now)).toEqual({
      ok: false,
      error: 'clock_skew',
    });
  });

  it('treats a t slightly in the future, within tolerance, as too_fast', () => {
    expect(parseContactRequest({ ...valid, t: now + 2000 }, now)).toEqual({
      ok: false,
      error: 'too_fast',
    });
  });
});

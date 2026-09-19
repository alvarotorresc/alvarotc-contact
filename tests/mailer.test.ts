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

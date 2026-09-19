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
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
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

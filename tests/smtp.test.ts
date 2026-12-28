import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, it, expect } from 'vitest';
import { buildContactMail, createSmtpMailer } from '../src/mailer';

interface FakeSmtp {
  server: Server;
  port: number;
  commands: string[];
  messages: string[];
}

// Speaks just enough SMTP to accept one login and one message, and never offers STARTTLS.
function startPlainSmtp(): Promise<FakeSmtp> {
  const commands: string[] = [];
  const messages: string[] = [];
  const server = createServer((socket: Socket) => {
    let buffer = '';
    let data: string[] | null = null;
    const reply = (line: string) => socket.write(`${line}\r\n`);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let end = buffer.indexOf('\r\n');
      while (end !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf('\r\n');
        if (data) {
          if (line === '.') {
            messages.push(data.join('\n'));
            data = null;
            reply('250 queued');
          } else {
            data.push(line);
          }
          continue;
        }
        commands.push(line);
        if (line.startsWith('EHLO')) reply('250-fake\r\n250 AUTH PLAIN');
        else if (line.startsWith('AUTH PLAIN')) reply('235 ok');
        else if (line === 'DATA') {
          data = [];
          reply('354 go ahead');
        } else if (line === 'QUIT') socket.end('221 bye\r\n');
        else reply('250 ok');
      }
    });
    reply('220 fake ESMTP');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, port, commands, messages });
    });
  });
}

describe('createSmtpMailer over plain SMTP', () => {
  let smtp: FakeSmtp | undefined;

  afterEach(async () => {
    const server = smtp?.server;
    if (server) await new Promise((resolve) => server.close(resolve));
    smtp = undefined;
  });

  const connect = (port: number) =>
    createSmtpMailer({ host: '127.0.0.1', port, user: 'bridge-user', pass: 'bridge-pass' });

  it('logs in and delivers the message when the server offers no TLS', async () => {
    smtp = await startPlainSmtp();
    await connect(smtp.port).send(
      buildContactMail(
        { from: 'me@proton.me', to: 'hello@alvarotc.com' },
        { from: 'jane@company.com', subject: 'Backend role', body: 'Hello there, long enough.' },
      ),
    );

    const credentials = Buffer.from('\0bridge-user\0bridge-pass').toString('base64');
    expect(smtp.commands).toContain(`AUTH PLAIN ${credentials}`);
    expect(smtp.commands).toContain('MAIL FROM:<me@proton.me>');
    expect(smtp.commands).toContain('RCPT TO:<hello@alvarotc.com>');
    expect(smtp.commands).not.toContain('STARTTLS');
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.messages[0]).toContain('Reply-To: jane@company.com');
    expect(smtp.messages[0]).toContain('Subject: [contact form] Backend role');
    expect(smtp.messages[0]).toContain('X-Contact-Source: alvarotc.com');
    expect(smtp.messages[0]).toContain('Hello there, long enough.');
  });

  it('reports the server as ready', async () => {
    smtp = await startPlainSmtp();
    await expect(connect(smtp.port).verify()).resolves.toBe(true);
  });
});

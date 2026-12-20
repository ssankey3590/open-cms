// Optional SMTP email sender for self-service password resets and notification emails.
// Gated on SMTP_HOST (or a test transport registered via setEmailTransport): when neither
// is set, sendEmail() is a silent no-op and returns false.
import net from 'node:net';
import tls from 'node:tls';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type EmailTransport = (msg: EmailMessage) => Promise<void>;

let customTransport: EmailTransport | null = null;

export function setEmailTransport(transport: EmailTransport | null): void {
  customTransport = transport;
}

export function isEmailConfigured(): boolean {
  return customTransport !== null || Boolean(process.env.SMTP_HOST?.trim());
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

// Minimal dependency-free SMTP client (supports plain SMTP, implicit TLS via SMTP_SECURE=true,
// and AUTH PLAIN when SMTP_USER / SMTP_PASS are set).
async function sendViaSmtp(msg: EmailMessage): Promise<void> {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return;
  const port = Number(process.env.SMTP_PORT) || (process.env.SMTP_SECURE === 'true' ? 465 : 587);
  const secure = process.env.SMTP_SECURE === 'true';
  const user = process.env.SMTP_USER ?? '';
  const pass = process.env.SMTP_PASS ?? '';
  const from = sanitizeHeader(process.env.SMTP_FROM || 'noreply@opencms.local');
  const to = sanitizeHeader(msg.to);
  const subject = sanitizeHeader(msg.subject);

  const socket: net.Socket | tls.TLSSocket = secure
    ? tls.connect({ host, port, servername: host })
    : net.connect({ host, port });

  socket.setTimeout(10_000);

  let buffer = '';
  const readResponse = (): Promise<{ code: number; text: string }> => new Promise((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]!;
        if (/^\d{3} /.test(line)) {
          buffer = lines.slice(i + 1).join('\r\n');
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), text: lines.slice(0, i + 1).join('\n') });
          return;
        }
      }
    };
    const onError = (err: Error) => { cleanup(); reject(err); };
    const onTimeout = () => { cleanup(); socket.destroy(); reject(new Error('SMTP timeout')); };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('timeout', onTimeout);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('timeout', onTimeout);
  });

  const command = async (line: string, expectedCodes: number[]) => {
    socket.write(`${line}\r\n`);
    const res = await readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error (${res.code}): ${res.text}`);
    }
    return res;
  };

  try {
    const greeting = await readResponse();
    if (greeting.code !== 220) throw new Error(`Unexpected SMTP greeting: ${greeting.code}`);
    await command('EHLO opencms', [250]);
    if (user && pass) {
      const auth = Buffer.from(`\0${user}\0${pass}`).toString('base64');
      await command(`AUTH PLAIN ${auth}`, [235]);
    }
    await command(`MAIL FROM:<${from}>`, [250]);
    await command(`RCPT TO:<${to}>`, [250, 251]);
    await command('DATA', [354]);
    const body = msg.text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    const data = [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      body,
      '.',
    ].join('\r\n');
    await command(data, [250]);
    await command('QUIT', [221]).catch(() => {});
  } finally {
    socket.end();
  }
}

export async function sendEmail(msg: EmailMessage): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  if (customTransport) {
    await customTransport(msg);
    return true;
  }
  await sendViaSmtp(msg);
  return true;
}

export async function sendPasswordResetEmail(to: string, name: string, token: string): Promise<boolean> {
  const baseUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Reset your OpenCMS password',
    text: [
      `Hi ${name || 'there'},`,
      '',
      'We received a request to reset your OpenCMS password.',
      `Use the link below within 1 hour to choose a new password:`,
      '',
      resetUrl,
      '',
      'If you did not request a password reset, you can safely ignore this email.',
    ].join('\n'),
  });
}

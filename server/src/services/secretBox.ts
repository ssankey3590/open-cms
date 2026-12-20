// Symmetric encryption at rest for sensitive secrets stored in MongoDB (TOTP secrets,
// OIDC client secrets). Key is derived from JWT_SECRET via HKDF-SHA256.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { jwtSecret } from './authTokens';

const VERSION = 'v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;

function deriveKey(): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(jwtSecret(), 'utf8'), 'opencms-secret-box-v1', 'aes-256-gcm', KEY_BYTES));
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
}

export function decryptSecret(sealed: string): string {
  const parts = sealed.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Invalid encrypted secret format');
  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const ct = Buffer.from(parts[3]!, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

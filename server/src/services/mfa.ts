// RFC 6238 TOTP multi-factor authentication & single-use recovery codes.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { ObjectId } from 'mongodb';
import { isRecoveryCodeFormat, isTotpCodeFormat, normalizeMfaCode } from '@opencms/shared';
import { jwtSecret } from './authTokens';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const MFA_CHALLENGE_TTL_SECONDS = 300;
const RECOVERY_CODE_COUNT = 8;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(raw: string): Buffer {
  const clean = normalizeMfaCode(raw).replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]!);
    if (idx === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

// Computes the 6-digit RFC 6238 TOTP code for a given secret and timestamp.
export function totpCode(secret: string, timeMs = Date.now(), stepSeconds = TOTP_STEP_SECONDS): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const digest = createHmac('sha1', key).update(counterBuf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24)
    | ((digest[offset + 1]! & 0xff) << 16)
    | ((digest[offset + 2]! & 0xff) << 8)
    | (digest[offset + 3]! & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// Verifies a 6-digit TOTP code allowing ±window time steps for clock skew.
export function verifyTotp(secret: string, rawCode: string, timeMs = Date.now(), window = 1): boolean {
  if (!isTotpCodeFormat(rawCode)) return false;
  const normalized = normalizeMfaCode(rawCode);
  for (let delta = -window; delta <= window; delta++) {
    const candidate = totpCode(secret, timeMs + delta * TOTP_STEP_SECONDS * 1000);
    if (safeEqual(candidate, normalized)) return true;
  }
  return false;
}

export function hashRecoveryCode(rawCode: string): string {
  const normalized = normalizeMfaCode(rawCode);
  return createHmac('sha256', jwtSecret()).update(`recovery:${normalized}`).digest('hex');
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): { plain: string[]; hashes: string[] } {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i++) {
    const hex = randomBytes(5).toString('hex').toUpperCase();
    const formatted = `${hex.slice(0, 5)}-${hex.slice(5)}`;
    plain.push(formatted);
    hashes.push(hashRecoveryCode(formatted));
  }
  return { plain, hashes };
}

export function consumeRecoveryCode(hashes: string[], rawCode: string): { matched: boolean; remaining: string[] } {
  if (!isRecoveryCodeFormat(rawCode)) return { matched: false, remaining: hashes };
  const target = hashRecoveryCode(rawCode);
  let matchedIndex = -1;
  for (let i = 0; i < hashes.length; i++) {
    if (safeEqual(hashes[i]!, target)) matchedIndex = i;
  }
  if (matchedIndex === -1) return { matched: false, remaining: hashes };
  return { matched: true, remaining: hashes.filter((_, i) => i !== matchedIndex) };
}

// Short-lived JWT issued after password verification when MFA is enabled.
export function signMfaChallenge(userId: ObjectId): string {
  return jwt.sign({ typ: 'mfa_challenge' }, jwtSecret(), {
    subject: userId.toHexString(),
    expiresIn: MFA_CHALLENGE_TTL_SECONDS,
  });
}

export function verifyMfaChallenge(token: string): string | null {
  try {
    const payload = jwt.verify(token, jwtSecret());
    if (typeof payload !== 'object' || payload.typ !== 'mfa_challenge' || typeof payload.sub !== 'string') return null;
    return payload.sub;
  } catch {
    return null;
  }
}

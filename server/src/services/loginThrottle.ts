// Protection against password guessing (docs/design.md, "Signing in"). Every wrong password
// (or unknown email) at sign-in is recorded in `login_failures`; once there are too many in
// the last 15 minutes, sign-in pauses for that account and address, that account, or that
// address. Stored in MongoDB rather than memory, so a restart doesn't reset it.
import { ObjectId, type Filter } from 'mongodb';
import { collections } from '../db/mongo';
import type { LoginFailureDoc } from '../db/schema';

export const LOGIN_THROTTLE = {
  windowMs: 15 * 60_000,      // the TTL index in migration 012 matches this
  perAccountAndAddress: 5,
  perAccount: 20,             // from any addresses: someone guessing from many machines
  perAddress: 50,             // for any accounts: one machine trying many accounts
} as const;

// `times` newest first. With at least `limit` of them, sign-in stays paused until the
// limit-th newest leaves the window; returns that moment (ms), or 0.
function pausedUntil(times: Date[], limit: number): number {
  return times.length >= limit ? times[limit - 1]!.getTime() + LOGIN_THROTTLE.windowMs : 0;
}

async function newest(filter: Filter<LoginFailureDoc>, limit: number, now: number): Promise<Date[]> {
  const docs = await collections().loginFailures
    .find({ ...filter, at: { $gt: new Date(now - LOGIN_THROTTLE.windowMs) } }, { projection: { at: 1 } })
    .sort({ at: -1 }).limit(limit).toArray();
  return docs.map(d => d.at);
}

// The email and address come from the request: `$eq` makes sure they're only ever compared,
// never read as query operators.
const byEmail = (email: string) => ({ email: { $eq: email } });
const byAddress = (ip: string) => ({ ip: { $eq: ip } });

// Seconds until this email may try to sign in from this address again; 0 if it may now.
export async function signInWait(email: string, ip: string, now = Date.now()): Promise<number> {
  const { perAccountAndAddress, perAccount, perAddress } = LOGIN_THROTTLE;
  const checks: [Filter<LoginFailureDoc>, number][] = [
    [{ ...byEmail(email), ...byAddress(ip) }, perAccountAndAddress], [byEmail(email), perAccount], [byAddress(ip), perAddress],
  ];
  const until = Math.max(...await Promise.all(checks.map(async ([filter, limit]) => pausedUntil(await newest(filter, limit, now), limit))));
  return until > now ? Math.ceil((until - now) / 1000) : 0;
}

export function waitMessage(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

export async function recordSignInFailure(email: string, ip: string): Promise<void> {
  await collections().loginFailures.insertOne({ _id: new ObjectId(), email, ip, at: new Date() });
}

// After a successful sign-in: that account and address start counting again.
export async function clearSignInFailures(email: string, ip: string): Promise<void> {
  await collections().loginFailures.deleteMany({ ...byEmail(email), ...byAddress(ip) });
}

// An org admin lets someone sign in again: all of that account's failures go.
export async function unlockSignIn(email: string): Promise<void> {
  await collections().loginFailures.deleteMany(byEmail(email));
}

// When each of these accounts may sign in again, for those paused now (by the account
// limit, or the account-and-address one from any address). The address-wide limit
// pauses an address, not an account, so it isn't listed.
export async function signInLocks(emails?: string[], now = Date.now()): Promise<Map<string, Date>> {
  const docs = await collections().loginFailures
    .find({ ...(emails && { email: { $in: emails } }), at: { $gt: new Date(now - LOGIN_THROTTLE.windowMs) } })
    .sort({ at: -1 }).toArray();
  const byAccount = new Map<string, Date[]>();
  const byPair = new Map<string, { email: string; times: Date[] }>();
  for (const d of docs) {
    byAccount.set(d.email, [...(byAccount.get(d.email) ?? []), d.at]);
    const key = JSON.stringify([d.email, d.ip]);
    const pair = byPair.get(key) ?? { email: d.email, times: [] };
    pair.times.push(d.at);
    byPair.set(key, pair);
  }
  const locks = new Map<string, Date>();
  const note = (email: string, until: number) => {
    if (until > now && until > (locks.get(email)?.getTime() ?? 0)) locks.set(email, new Date(until));
  };
  for (const [email, times] of byAccount) note(email, pausedUntil(times, LOGIN_THROTTLE.perAccount));
  for (const { email, times } of byPair.values()) note(email, pausedUntil(times, LOGIN_THROTTLE.perAccountAndAddress));
  return locks;
}

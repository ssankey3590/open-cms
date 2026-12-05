import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSWORD, api, cookieFor, createUser } from './helpers';

// A small allowance, so the tests reach it quickly (the default is 1000 a minute).
const LIMIT = 3;
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.API_RATE_LIMIT;
  process.env.API_RATE_LIMIT = String(LIMIT);
});

afterEach(() => {
  if (saved === undefined) delete process.env.API_RATE_LIMIT;
  else process.env.API_RATE_LIMIT = saved;
  vi.restoreAllMocks();
});

type Headers = Record<string, string>;
const me = (headers: Headers) => api().get('/api/auth/me').set(headers);
// The address a request comes from, as the reverse proxy in front of the app reports it.
const from = (address: string): Headers => ({ 'X-Forwarded-For': address });
const signIn = (email: string, address: string) =>
  api().post('/api/auth/login').set(from(address)).send({ email, password: PASSWORD });

async function useUp(headers: Headers) {
  for (let i = 0; i < LIMIT; i++) expect((await me(headers)).status).not.toBe(429);
}

describe('the API request limit', () => {
  it('lets each person make API_RATE_LIMIT requests a minute, then asks them to wait', async () => {
    const cookie = await cookieFor(await createUser());
    for (let i = 0; i < LIMIT; i++) {
      const res = await me({ Cookie: cookie });
      expect(res.status).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBe(String(LIMIT));
      expect(res.headers['x-ratelimit-remaining']).toBe(String(LIMIT - i - 1));
    }

    const res = await me({ Cookie: cookie });
    expect(res.status).toBe(429);
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(res.body).toEqual({
      error: `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`,
      details: { code: 'rate_limited', retryAfter },
    });
  });

  it('counts each person separately, even from the same address', async () => {
    const ada = await cookieFor(await createUser());
    const bob = await cookieFor(await createUser());
    await useUp({ Cookie: ada, ...from('198.51.100.1') });
    expect((await me({ Cookie: ada, ...from('198.51.100.1') })).status).toBe(429);
    expect((await me({ Cookie: bob, ...from('198.51.100.1') })).status).toBe(200);
    // Signing in from elsewhere doesn't give the same person more.
    expect((await me({ Cookie: ada, ...from('198.51.100.2') })).status).toBe(429);
  });

  it('counts requests with a personal access token by the address they come from', async () => {
    const cookie = await cookieFor(await createUser());
    const { body } = await api().post('/api/account/tokens').set('Cookie', cookie).send({ name: 'Script' });
    const bearer = { Authorization: `Bearer ${body.token as string}` };

    await useUp({ ...bearer, ...from('198.51.100.7') });
    const res = await me({ ...bearer, ...from('198.51.100.7') });
    expect(res.status).toBe(429);
    expect(res.body.details.code).toBe('rate_limited');
    // Another address has its own allowance, and the person's browser counts for them.
    expect((await me({ ...bearer, ...from('198.51.100.8') })).status).toBe(200);
    expect((await me({ Cookie: cookie, ...from('198.51.100.7') })).status).toBe(200);
  });

  it('counts sign-ins, signed-out requests and made-up cookies by address too', async () => {
    const user = await createUser();
    await useUp(from('198.51.100.9'));
    expect((await signIn(user.email, '198.51.100.9')).status).toBe(429);
    expect((await me({ Cookie: 'token=made-up', ...from('198.51.100.9') })).status).toBe(429);
    expect((await signIn(user.email, '198.51.100.10')).status).toBe(200);
  });

  it('starts counting again once the minute is up', async () => {
    const cookie = await cookieFor(await createUser());
    await useUp({ Cookie: cookie });
    expect((await me({ Cookie: cookie })).status).toBe(429);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    expect((await me({ Cookie: cookie })).status).toBe(200);
  });

  it('leaves out the health check and the Delivery API, which has its own limit per token', async () => {
    await useUp(from('198.51.100.11'));
    expect((await me(from('198.51.100.11'))).status).toBe(429);
    expect((await api().get('/api/health').set(from('198.51.100.11'))).status).toBe(200);
    expect((await api().get('/v1/delivery/entries').set(from('198.51.100.11'))).status).toBe(401);
  });

  it('allows 1000 requests a minute unless API_RATE_LIMIT says otherwise', async () => {
    delete process.env.API_RATE_LIMIT;
    const res = await me({ Cookie: await cookieFor(await createUser()) });
    expect(res.status).toBe(200);
    expect(res.headers['x-ratelimit-limit']).toBe('1000');
  });
});

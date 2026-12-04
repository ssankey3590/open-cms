import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';

function mockFetch(status: number, body?: unknown) {
  const fn = vi.fn().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api', () => {
  it('sends JSON with cookies and returns the parsed body', async () => {
    const fetchMock = mockFetch(200, { ok: true });
    await expect(api('/teams', 'POST', { name: 'Ops' })).resolves.toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/teams');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: '{"name":"Ops"}' });
  });

  it('returns undefined for 204 No Content', async () => {
    mockFetch(204);
    await expect(api('/projects/x/members/y', 'DELETE')).resolves.toBeUndefined();
  });

  it("throws ApiError with the server's message", async () => {
    mockFetch(409, { error: 'A project must have at least one owner.' });
    const err = await api('/x').catch(e => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, message: 'A project must have at least one owner.' });
  });

  it('falls back to a generic message when the body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html lang="en">', { status: 502 })));
    await expect(api('/x')).rejects.toMatchObject({ status: 502, message: 'Request failed (502)' });
  });
});

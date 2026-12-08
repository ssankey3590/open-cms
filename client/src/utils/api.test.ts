import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, apiFile, uploadFile } from './api';

function mockFetch(status: number, body?: unknown) {
  const fn = vi.fn().mockImplementation(async () =>
    new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

// The cookies the page can read (the sign-in cookie itself is httpOnly).
beforeEach(() => {
  vi.stubGlobal('document', { cookie: 'opencms-other=1; csrf_token=t0k3n' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CSRF token', () => {
  const sent = (fetchMock: ReturnType<typeof mockFetch>) =>
    fetchMock.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers).get('X-CSRF-Token'));

  it('goes with every request that changes something, from its cookie', async () => {
    const fetchMock = mockFetch(200, {});
    await api('/teams', 'POST', { name: 'Ops' });
    await api('/teams/x', 'PATCH', { name: 'Ops' });
    await api('/teams/x/members/y', 'PUT', {});
    await api('/teams/x', 'DELETE');
    await uploadFile('/projects/p/assets', new File(['hi'], 'hi.txt', { type: 'text/plain' }));
    await apiFile('/projects/p/entries/spreadsheet', {}, 'entries.xlsx');
    expect(sent(fetchMock)).toEqual(['t0k3n', 't0k3n', 't0k3n', 't0k3n', 't0k3n', 't0k3n']);
  });

  it("isn't sent when reading, or when there's no cookie", async () => {
    const fetchMock = mockFetch(200, {});
    await api('/teams');
    vi.stubGlobal('document', { cookie: '' });
    await api('/auth/login', 'POST', { email: 'a@example.com', password: 'x' });
    expect(sent(fetchMock)).toEqual([null, null]);
  });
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

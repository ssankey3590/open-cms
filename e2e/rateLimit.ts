// The API's request limit (docs/design.md §2, "Request limits"): past its requests a minute it
// answers 429 rate_limited with Retry-After, the seconds until that minute is up. Signing in and
// personal access tokens count for the address they come from, which the tests share with the
// skills' scripts (skills.test.ts runs them by the hundred), so the tests' own sign-ins and
// requests wait that out and are sent once more, as opencms.py does (rate_limit_wait). The
// request did nothing, so sending it again is safe.
export const MAX_RATE_LIMIT_WAIT = 60;

// Seconds to wait before sending a request again, or null to take its answer as it is: a 429
// from the sign-in throttle (too_many_attempts) is an answer to check, not a limit to wait out.
export async function rateLimitWait(status: number, retryAfter: string | null | undefined, body: () => Promise<unknown>): Promise<number | null> {
  if (status !== 429) return null;
  const answer = (await body().catch(() => null)) as { details?: { code?: unknown } } | null;
  if (answer?.details?.code !== 'rate_limited') return null;
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  return seconds >= 0 && seconds <= MAX_RATE_LIMIT_WAIT ? seconds : null;
}

export const waitSeconds = (seconds: number) => new Promise(resolve => setTimeout(resolve, seconds * 1000));

// fetch for a test's own requests, waiting out the request limit once.
export async function fetchWaitingOutLimit(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  const wait = await rateLimitWait(res.status, res.headers.get('Retry-After'), () => res.clone().json());
  if (wait === null) return res;
  await waitSeconds(wait);
  return fetch(url, init);
}

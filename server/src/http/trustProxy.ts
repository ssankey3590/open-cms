// Express's 'trust proxy' setting from TRUST_PROXY, which decides whose X-Forwarded-For
// req.ip believes (the sign-in throttle counts by address). The default trusts proxies on
// the machine or a private network, like nginx in compose, but not clients connecting
// straight from the internet. "true"/"false", a hop count, or a list of addresses/subnets.
export const DEFAULT_TRUST_PROXY = 'loopback, linklocal, uniquelocal';

export function trustProxySetting(value: string | undefined): boolean | number | string {
  const v = value?.trim();
  if (!v) return DEFAULT_TRUST_PROXY;
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

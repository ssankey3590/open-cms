// Moving back in time, for limits counted in memory (the API's requests a minute): the
// count's minute starts at its first request, as Date.now says, so requests made "earlier"
// leave less of their minute, or none.
export async function earlier<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now;
  Date.now = () => now() - ms;
  try {
    return await fn();
  } finally {
    Date.now = now;
  }
}

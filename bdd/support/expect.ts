// Assertions for Then steps (node:assert, so failures show a diff).
import assert from 'node:assert/strict';

// Keeps only what `expected` mentions: object keys it names, array items it lists (an
// array must still have the same length). So a feature states just what matters.
export function projectOnto(actual: unknown, expected: unknown): unknown {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return actual;
    return actual.map((item, i) => (i < expected.length ? projectOnto(item, expected[i]) : item));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return actual;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(expected)) {
      if (key in actual) out[key] = projectOnto((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key]);
    }
    return out;
  }
  return actual;
}

// Without a message, node:assert shows the diff.
export function expectSubset(actual: unknown, expected: unknown): void {
  assert.deepStrictEqual(projectOnto(actual, expected), expected);
}

// "items.0.title" → value
export function valueAt(value: unknown, path: string): unknown {
  if (!path) return value;
  return path.split('.').reduce<unknown>((v, key) => (v == null ? undefined : (v as Record<string, unknown>)[key]), value);
}

export { assert };

// Regex patterns for single line text fields (format 'regex').
// Patterns are written by schema editors and run on the server for every entry save,
// so they go through RE2 (re2js: a pure-JS port of Google's RE2) instead of RegExp:
// RE2 matches in time linear in the input, so no pattern can block the event loop
// (ReDoS). The price is RE2's syntax: no backreferences or lookaround.
// A pattern must match the whole value, like HTML's `pattern` attribute.
import { RE2JS } from 're2js';

export const TEXT_PATTERN_LIMITS = {
  maxLength: 500,          // characters in a pattern
  maxMessageLength: 200,   // characters in its error message
} as const;

export const DEFAULT_PATTERN_MESSAGE = "Doesn't match the required pattern";

type Compiled = { re: RE2JS } | { error: string };

// Validators are rebuilt often (every form render, every save), so compile each
// pattern once. Bounded: schemas only hold so many patterns, but be safe.
const cache = new Map<string, Compiled>();
const CACHE_MAX = 500;

function compile(pattern: string): Compiled {
  const hit = cache.get(pattern);
  if (hit) return hit;
  let out: Compiled;
  if (pattern.length > TEXT_PATTERN_LIMITS.maxLength) {
    out = { error: `At most ${TEXT_PATTERN_LIMITS.maxLength} characters` };
  } else {
    try {
      out = { re: RE2JS.compile(pattern) };
    } catch (e) {
      out = { error: describeSyntaxError(e) };
    }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(pattern, out);
  return out;
}

function describeSyntaxError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const detail = raw.replace(/^error parsing regexp:\s*/, '');
  if (/^invalid escape sequence: `\\[1-9]/.test(detail)) return 'Backreferences (\\1, \\2 …) aren’t supported';
  if (/`\(\?<?[=!]/.test(detail)) return 'Lookahead and lookbehind aren’t supported';
  return `Not a valid pattern: ${detail}`;
}

// Why a pattern can't be used, or null when it's fine.
export function textPatternProblem(pattern: string): string | null {
  if (pattern === '') return 'Enter a pattern';
  const c = compile(pattern);
  return 'error' in c ? c.error : null;
}

// Whether the whole value matches. An unusable pattern matches nothing; schema
// validation refuses those, so this only happens while the builder is mid-edit.
export function matchesTextPattern(pattern: string, value: string): boolean {
  const c = compile(pattern);
  return 're' in c && c.re.matches(value);
}

// Whether a pattern can be checked at all (the form skips the check while it can't).
export function isUsableTextPattern(pattern: string): boolean {
  return pattern !== '' && 're' in compile(pattern);
}
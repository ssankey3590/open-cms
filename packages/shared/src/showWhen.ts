// Conditional field visibility (`showWhen`): hides a field in the entry form and skips its
// `required` check when a sibling scalar field doesn't satisfy the condition.
import type { FieldDef, FieldType } from './fields';

export const SHOW_WHEN_OPERATORS = ['equals', 'not_equals', 'contains', 'is_set', 'is_empty'] as const;
export type ShowWhenOperator = (typeof SHOW_WHEN_OPERATORS)[number];

export interface ShowWhenCondition {
  field: string;
  operator: ShowWhenOperator;
  value?: string | number | boolean;
}

export const SHOW_WHEN_OPERATOR_LABELS: Record<ShowWhenOperator, string> = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  is_set: 'is filled in',
  is_empty: 'is empty',
};

// Scalar field types that can be targeted by a showWhen condition.
export const SHOW_WHEN_SOURCE_TYPES: readonly FieldType[] = [
  'text', 'multiline', 'number', 'boolean', 'date', 'select', 'taxonomy', 'reference',
];

function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function matchesEquals(actual: unknown, expected: string | number | boolean | undefined): boolean {
  if (expected === undefined) return false;
  if (Array.isArray(actual)) {
    return actual.some(item => item === expected || String(item) === String(expected));
  }
  if (typeof actual === 'boolean' || typeof expected === 'boolean') {
    const expBool = typeof expected === 'boolean' ? expected : expected === 'true';
    return Boolean(actual) === expBool;
  }
  if (typeof actual === 'number' && typeof expected === 'number') {
    return actual === expected;
  }
  if (actual === undefined || actual === null) return false;
  return String(actual) === String(expected);
}

// Whether `field` should be visible (and subject to `required`) given its sibling `values`.
export function isFieldVisible(
  field: { showWhen?: ShowWhenCondition },
  values: Record<string, unknown>,
): boolean {
  const cond = field.showWhen;
  if (!cond) return true;
  const actual = values[cond.field];
  switch (cond.operator) {
    case 'is_set':
      return typeof actual === 'boolean' ? actual === true : !isEmptyValue(actual);
    case 'is_empty':
      return typeof actual === 'boolean' ? actual !== true : isEmptyValue(actual);
    case 'equals':
      return matchesEquals(actual, cond.value);
    case 'not_equals':
      return !matchesEquals(actual, cond.value);
    case 'contains': {
      const needle = String(cond.value ?? '').toLowerCase();
      if (!needle) return false;
      if (Array.isArray(actual)) return actual.some(item => String(item ?? '').toLowerCase().includes(needle));
      if (typeof actual === 'string' || typeof actual === 'number') return String(actual).toLowerCase().includes(needle);
      return false;
    }
  }
}

// Semantic validation for a field's `showWhen` condition against its sibling fields.
export function showWhenProblem(field: FieldDef, siblings: FieldDef[]): string | null {
  const cond = field.showWhen;
  if (!cond) return null;
  if (cond.field === field.uid) return 'A field can’t depend on itself';
  const target = siblings.find(s => s.uid === cond.field);
  if (!target) return `Field "${cond.field}" does not exist at the same level`;
  if (!SHOW_WHEN_SOURCE_TYPES.includes(target.type) || target.multiple) {
    return 'Choose a single-value scalar field at the same level';
  }
  if (cond.operator === 'is_set' || cond.operator === 'is_empty') {
    if (cond.value !== undefined) return 'This condition does not take a value';
  } else if (cond.value === undefined || cond.value === '') {
    return 'Enter a value to compare against';
  }
  return null;
}
